"""JSON-file persistence with locking, booking idempotency, and fail-loud corruption handling."""
from __future__ import annotations
import json
import os
import threading
from pathlib import Path
from datetime import datetime, timezone

from app.config import DATA_DIR

STORE_PATH = Path(DATA_DIR) / "state.json"
_lock = threading.RLock()
DATABASE_URL = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL")


def _postgres() -> bool:
    return bool(DATABASE_URL)


def _postgres_connect():
    import psycopg
    return psycopg.connect(DATABASE_URL)


def _postgres_mutate(mutator):
    """Atomically read/update/write application state with a transaction lock."""
    with _postgres_connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "CREATE TABLE IF NOT EXISTS tidewell_agent_state "
                "(id smallint PRIMARY KEY, state jsonb NOT NULL)"
            )
            cur.execute("SELECT pg_advisory_xact_lock(7312401)")
            cur.execute("SELECT state FROM tidewell_agent_state WHERE id = 1")
            row = cur.fetchone()
            state = row[0] if row else _empty()
            if isinstance(state, str):
                state = json.loads(state)
            for key in ("conversations", "handoffs", "bookings", "refunds"):
                state.setdefault(key, {} if key == "conversations" else [])
            result = mutator(state)
            cur.execute(
                "INSERT INTO tidewell_agent_state (id, state) VALUES (1, %s::jsonb) "
                "ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state",
                (json.dumps(state),),
            )
        conn.commit()
        return result


def _empty() -> dict:
    return {
        "conversations": {},
        "handoffs": [],
        "bookings": [],
        "refunds": [],
    }


def load() -> dict:
    if _postgres():
        with _postgres_connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "CREATE TABLE IF NOT EXISTS tidewell_agent_state "
                    "(id smallint PRIMARY KEY, state jsonb NOT NULL)"
                )
                cur.execute("SELECT state FROM tidewell_agent_state WHERE id = 1")
                row = cur.fetchone()
                if row is None:
                    data = _empty()
                    cur.execute(
                        "INSERT INTO tidewell_agent_state (id, state) VALUES (1, %s::jsonb)",
                        (json.dumps(data),),
                    )
                    conn.commit()
                    return data
                data = row[0]
                if isinstance(data, str):
                    data = json.loads(data)
                for key in ("conversations", "handoffs", "bookings", "refunds"):
                    data.setdefault(key, {} if key == "conversations" else [])
                return data
    if not STORE_PATH.exists():
        return _empty()
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        # Do not silently wipe recoverable data
        raise RuntimeError(
            f"state.json is corrupted and cannot be loaded: {exc}. "
            "Restore from backup before continuing."
        ) from exc
    if not isinstance(data, dict):
        raise RuntimeError("state.json has invalid shape (expected object).")
    for key in ("conversations", "handoffs", "bookings", "refunds"):
        data.setdefault(key, {} if key == "conversations" else [])
    return data


def save(state: dict) -> None:
    if _postgres():
        with _postgres_connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "CREATE TABLE IF NOT EXISTS tidewell_agent_state "
                    "(id smallint PRIMARY KEY, state jsonb NOT NULL)"
                )
                cur.execute(
                    "INSERT INTO tidewell_agent_state (id, state) VALUES (1, %s::jsonb) "
                    "ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state",
                    (json.dumps(state),),
                )
            conn.commit()
        return
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STORE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, default=str), encoding="utf-8")
    tmp.replace(STORE_PATH)


def append_message(conversation_id: str, role: str, content: str) -> None:
    if _postgres():
        def mutate(state: dict) -> None:
            conv = state["conversations"].setdefault(
                conversation_id,
                {"messages": [], "created_at": datetime.now(timezone.utc).isoformat()},
            )
            if "created_at" not in conv:
                conv["created_at"] = datetime.now(timezone.utc).isoformat()
            conv["messages"].append({
                "role": role,
                "content": content,
                "created_at": datetime.now(timezone.utc).isoformat(),
            })
        _postgres_mutate(mutate)
        return
    with _lock:
        state = load()
        conv = state["conversations"].setdefault(
            conversation_id,
            {"messages": [], "created_at": datetime.now(timezone.utc).isoformat()},
        )
        if "created_at" not in conv:
            conv["created_at"] = datetime.now(timezone.utc).isoformat()
        conv["messages"].append({
            "role": role,
            "content": content,
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        save(state)


def add_handoff(conversation_id: str, summary: str) -> None:
    if _postgres():
        def mutate(state: dict) -> None:
            for h in state["handoffs"]:
                if h.get("conversation_id") == conversation_id:
                    h["summary"] = summary
                    h["updated_at"] = datetime.now(timezone.utc).isoformat()
                    return
            state["handoffs"].append({
                "id": f"ho-{len(state['handoffs'])+1}",
                "conversation_id": conversation_id,
                "summary": summary,
                "created_at": datetime.now(timezone.utc).isoformat(),
            })
        _postgres_mutate(mutate)
        return
    with _lock:
        state = load()
        # One active handoff reason per conversation (update if already present)
        for h in state["handoffs"]:
            if h.get("conversation_id") == conversation_id:
                h["summary"] = summary
                h["updated_at"] = datetime.now(timezone.utc).isoformat()
                save(state)
                return
        state["handoffs"].append({
            "id": f"ho-{len(state['handoffs'])+1}",
            "conversation_id": conversation_id,
            "summary": summary,
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        save(state)


def add_booking(booking: dict) -> dict:
    """Idempotent: at most one booking per conversation_id."""
    if _postgres():
        def mutate(state: dict) -> dict:
            cid = booking.get("conversation_id")
            for existing in state["bookings"]:
                if existing.get("conversation_id") == cid:
                    return existing
            record = {
                **booking,
                "id": f"bk-{len(state['bookings'])+1}",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            state["bookings"].append(record)
            return record
        return _postgres_mutate(mutate)
    with _lock:
        state = load()
        cid = booking.get("conversation_id")
        for existing in state["bookings"]:
            if existing.get("conversation_id") == cid:
                return existing  # already booked – return existing record
        record = {
            **booking,
            "id": f"bk-{len(state['bookings'])+1}",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        state["bookings"].append(record)
        save(state)
        return record


def add_refund(refund: dict) -> dict:
    """Idempotently record an approved refund for the staff view."""
    if _postgres():
        def mutate(state: dict) -> dict:
            cid = refund.get("conversation_id")
            for existing in state["refunds"]:
                if existing.get("conversation_id") == cid:
                    return existing
            record = {
                **refund,
                "id": f"rf-{len(state['refunds']) + 1}",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            state["refunds"].append(record)
            return record
        return _postgres_mutate(mutate)
    with _lock:
        state = load()
        cid = refund.get("conversation_id")
        for existing in state["refunds"]:
            if existing.get("conversation_id") == cid:
                return existing
        record = {
            **refund,
            "id": f"rf-{len(state['refunds']) + 1}",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        state["refunds"].append(record)
        save(state)
        return record


def get_bookings_for_slot(visit_date: str, window: str) -> list[dict]:
    with _lock:
        state = load()
        return [
            b for b in state["bookings"]
            if (b.get("visit_date") or b.get("visitDate")) == visit_date
            and (b.get("time_window") or b.get("timeWindow")) == window
        ]


def get_all() -> dict:
    with _lock:
        state = load()
        conversations = [
            {
                "id": cid,
                "createdAt": data.get("created_at") or datetime.now(timezone.utc).isoformat(),
                "messages": data.get("messages", []),
            }
            for cid, data in state["conversations"].items()
        ]
        return {
            "conversations": conversations,
            "handoffs": state["handoffs"],
            "bookings": state["bookings"],
            "refunds": state.get("refunds", []),
        }

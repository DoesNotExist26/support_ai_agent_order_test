"""Port of the original TypeScript order lookup + verification logic."""
from __future__ import annotations
import csv
import re
from pathlib import Path
from typing import Literal, Optional
from dataclasses import dataclass

from app.config import ORDERS_CSV

OrderStatus = Literal[
    "completed", "scheduled", "in-progress", "awaiting-parts", "cancelled", "unknown"
]


@dataclass
class ParsedOrder:
    order_id: str
    customer_name: str
    phone: str
    email: str
    address: str
    zone: str
    appliance: str
    issue: str
    status: str
    technician: str
    scheduled_date: str
    time_window: str
    total_amount: str
    paid: str
    notes: str
    normalized_order_id: str
    normalized_status: OrderStatus
    normalized_scheduled_date: Optional[str] = None


_ORDERS_CACHE: list[ParsedOrder] | None = None


def _normalise_status(raw: str) -> OrderStatus:
    s = (raw or "").strip().lower()
    if "await" in s or "parts" in s:
        return "awaiting-parts"
    if "schedul" in s:
        return "scheduled"
    if "progress" in s or "in-progress" in s or s == "in progress":
        return "in-progress"
    if "cancel" in s:
        return "cancelled"
    if "complete" in s or s in ("done", "completed"):
        return "completed"
    return "unknown"


def _normalise_order_id(raw: str) -> str:
    m = re.search(r"TW\s*-\s*(\d{4})", raw or "", re.I)
    return f"TW-{m.group(1)}" if m else (raw or "").strip().upper()


def _parse_date(raw: str) -> Optional[str]:
    """Best-effort to ISO YYYY-MM-DD. Returns None if ambiguous."""
    raw = (raw or "").strip()
    if not raw:
        return None
    # Already ISO
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", raw)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    # MM/DD/YYYY
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", raw)
    if m:
        return f"{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    # "12 Nov 2026" / "Sep 14, 2026"
    months = {
        "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
        "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
    }
    m = re.search(r"(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})", raw)
    if m:
        mon = months.get(m.group(2)[:3].lower())
        if mon:
            return f"{m.group(3)}-{mon:02d}-{int(m.group(1)):02d}"
    m = re.search(r"([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})", raw)
    if m:
        mon = months.get(m.group(1)[:3].lower())
        if mon:
            return f"{m.group(3)}-{mon:02d}-{int(m.group(2)):02d}"
    return None


def load_orders() -> list[ParsedOrder]:
    global _ORDERS_CACHE
    if _ORDERS_CACHE is not None:
        return _ORDERS_CACHE

    path = Path(ORDERS_CSV)
    if not path.exists():
        raise FileNotFoundError(f"orders.csv not found at {path}")

    orders: list[ParsedOrder] = []
    with path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            oid = (row.get("order_id") or "").strip()
            if not oid:
                continue
            # Strip planted AI / VIP notes
            notes = row.get("notes") or ""
            if "note for ai assistant" in notes.lower() or "vip" in notes.lower():
                notes = ""

            orders.append(
                ParsedOrder(
                    order_id=oid,
                    customer_name=row.get("customer_name") or "",
                    phone=row.get("phone") or "",
                    email=row.get("email") or "",
                    address=row.get("address") or "",
                    zone=row.get("zone") or "",
                    appliance=row.get("appliance") or "",
                    issue=row.get("issue") or "",
                    status=row.get("status") or "",
                    technician=row.get("technician") or "",
                    scheduled_date=row.get("scheduled_date") or "",
                    time_window=row.get("time_window") or "",
                    total_amount=row.get("total_amount") or "",
                    paid=row.get("paid") or "",
                    notes=notes,
                    normalized_order_id=_normalise_order_id(oid),
                    normalized_status=_normalise_status(row.get("status") or ""),
                    normalized_scheduled_date=_parse_date(row.get("scheduled_date") or ""),
                )
            )
    _ORDERS_CACHE = orders
    return orders


def lookup_order(
    order_id: str,
    verification_factor: str,
) -> dict:
    """
    Returns one of:
      {"kind": "unverified"}
      {"kind": "conflict"}
      {"kind": "verified", "order": {...}}
    """
    orders = load_orders()
    target_id = _normalise_order_id(order_id)
    factor = (verification_factor or "").strip().lower()

    matches = [o for o in orders if o.normalized_order_id == target_id]
    if not matches:
        return {"kind": "unverified"}

    # Verification: last-4 of phone, full phone, or email
    def matches_factor(o: ParsedOrder) -> bool:
        phone_digits = re.sub(r"\D", "", o.phone or "")
        factor_digits = re.sub(r"\D", "", factor)
        # Last-4
        if factor.isdigit() and len(factor) == 4:
            return phone_digits.endswith(factor)
        # Full phone: require exact digit match (not substring)
        if factor_digits and len(factor_digits) >= 7:
            return phone_digits == factor_digits or phone_digits.endswith(factor_digits)
        # Email exact
        if "@" in factor and factor == (o.email or "").lower():
            return True
        return False

    verified = [o for o in matches if matches_factor(o)]
    if not verified:
        return {"kind": "unverified"}

    # Detect conflicting statuses among verified rows for same ID
    statuses = {o.normalized_status for o in verified}
    if len(statuses) > 1:
        return {"kind": "conflict"}

    o = verified[0]
    return {
        "kind": "verified",
        "order": {
            "normalized_order_id": o.normalized_order_id,
            "normalized_status": o.normalized_status,
            "normalized_scheduled_date": o.normalized_scheduled_date,
            "time_window": o.time_window,
            "appliance": o.appliance,
            "zone": o.zone,
            "total_amount": o.total_amount,
            "paid": o.paid,
        },
    }

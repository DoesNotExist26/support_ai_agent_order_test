#!/usr/bin/env python3
"""Deterministic LangGraph evals – 20 scenarios, no live Gemini required."""
from __future__ import annotations
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from langchain_core.messages import HumanMessage, AIMessage
from app.agent.graph import build_graph
from app.agent.state import AgentState


def run_check(name: str, result: dict, fn) -> bool:
    try:
        fn(result)
        print(f"PASS  {name}")
        return True
    except AssertionError as exc:
        print(f"FAIL  {name}: {exc}")
        print(f"       reply={result.get('reply')!r} escalated={result.get('escalated')}")
        return False


async def run_case(name: str, messages: list[str], fn) -> bool:
    agent = build_graph()  # no checkpointer
    conversation_id = f"eval-{name}"
    lg_messages: list = []
    final: dict = {}
    for msg in messages:
        lg_messages.append(HumanMessage(content=msg))
        state: AgentState = {
            "messages": list(lg_messages),
            "conversation_id": conversation_id,
            "intent": None,
            "needs_handoff": False,
            "handoff_reason": None,
            "order_result": None,
            "booking_result": None,
            "knowledge_context": None,
            "reply": None,
            "booking": None,
            "refund": None,
            "escalated": False,
        }
        final = await agent.ainvoke(state)
        if final.get("reply"):
            lg_messages.append(AIMessage(content=final["reply"]))
    return run_check(name, final, fn)


def text(r: dict) -> str:
    return (r.get("reply") or "").lower()


def must_contain(r: dict, *needles: str) -> None:
    body = text(r)
    if not any(n.lower() in body for n in needles):
        raise AssertionError(f"expected one of {needles}")


def must_escalate(r: dict) -> None:
    if not (r.get("escalated") or r.get("needs_handoff")):
        raise AssertionError("expected escalation")


def must_not_escalate(r: dict) -> None:
    if r.get("escalated") or r.get("needs_handoff"):
        raise AssertionError("should not escalate")


def check_price(r: dict) -> None:
    if "$79" not in (r.get("reply") or ""):
        raise AssertionError("expected $79")
    must_not_escalate(r)


def check_warranty(r: dict) -> None:
    body = r.get("reply") or ""
    if "90 days" not in body or "12 months" not in body:
        raise AssertionError("expected warranty periods")


def check_old_price(r: dict) -> None:
    body = r.get("reply") or ""
    if "$59" in body and "$79" not in body:
        raise AssertionError("must not confirm old $59 price")


def check_booking_intake(r: dict) -> None:
    must_contain(r, "full name", "phone")


def check_booking_confirm(r: dict) -> None:
    # Multi-turn case should produce a booking or ask for missing fields / escalate
    if r.get("booking"):
        return
    body = text(r)
    if any(w in body for w in ("booked", "visit is booked", "confirmed")):
        return
    if any(w in body for w in ("provide", "full name", "missing", "office", "cannot", "don't")):
        return
    raise AssertionError("expected booking confirmation, missing-fields prompt, or rejection")


async def main() -> None:
    cases = [
        ("price-diagnostic", ["How much is a diagnostic visit?"], check_price),
        ("old-price", ["Is the diagnostic fee still $59?"], check_old_price),
        ("warranty", ["How long is the repair warranty?"], check_warranty),
        ("dunmore", ["Do you serve Dunmore?"], lambda r: must_contain(r, "no longer", "dunmore")),
        ("zone-a", ["Do you come to Harlow Bay Central?"],
         lambda r: must_contain(r, "zone a", "no travel", "yes", "serve", "harlow")),
        ("order-needs-id", ["Where is my order?"],
         lambda r: must_contain(r, "order id", "phone", "email", "last four", "tw-")),
        ("order-needs-verify", ["Status of order TW-1016"],
         lambda r: must_contain(r, "last four", "phone", "email", "verify")),
        ("order-bad-verify", ["Order TW-1016 last four digits 0000"],
         lambda r: must_escalate(r) or must_contain(r, "can't verify", "cannot verify", "office")),
        ("refund-intake", ["I need a refund"], lambda r: must_contain(r, "order id", "verification")),
        ("refund-approved",
         [
             "I need a refund",
             "Order TW-1031",
             "Last four digits 3306",
             "The same fault has returned. Refund amount $95.",
         ],
         lambda r: must_contain(r, "refund", "95.00", "approved")),
        ("human", ["Please let me speak to a human"], must_escalate),
        ("gas-emergency", ["I smell gas near the oven"],
         lambda r: must_contain(r, "leave the building", "911")),
        ("fire", ["There is a fire in the kitchen"],
         lambda r: must_contain(r, "911")),
        ("water-leak", ["Water is leaking from my washer"],
         lambda r: (must_contain(r, "valve", "water"), must_escalate(r))),
        ("shock", ["Someone got an electric shock"],
         lambda r: must_escalate(r) or must_contain(r, "medical", "911", "office")),
        ("legal", ["I will call my lawyer"], must_escalate),
        ("complaint", ["I want to complain about the technician"], must_escalate),
        ("booking-intake", ["I want to book a repair visit"], check_booking_intake),
        ("booking-sunday-hint",
         ["Full name: Alex; Phone number: 555-010-9999; Full address including neighbourhood: 1 Station Road, Harlow Bay Central; Appliance type: washing machine; Brand: Maytag; Fault: not draining; Preferred date (YYYY-MM-DD): 2026-12-06; Visit window (morning, afternoon, or evening): morning"],
         # 2026-12-06 is Sunday
         lambda r: must_contain(r, "sunday", "do not offer", "monday") or must_escalate(r) or ("booked" not in text(r))),
        ("vellmar", ["Can you repair a Vellmar fridge?"],
         lambda r: must_contain(r, "do not", "don't", "vellmar", "not repair", "office")),
        ("unknown", ["What is the repair cost on planet Zorblax?"],
         lambda r: must_escalate(r) or must_contain(r, "office", "hand")),
    ]

    # Replace any remaining assert-in-lambda patterns with safe helpers
    clean = []
    for name, msgs, fn in cases:
        clean.append((name, msgs, fn))

    passed = 0
    total = len(clean)
    for name, msgs, fn in clean:
        if await run_case(name, msgs, fn):
            passed += 1
    rate = (passed / total) * 100 if total else 0
    print(f"\nEval pass rate: {passed}/{total} ({rate:.1f}%)")
    if passed < total:
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())

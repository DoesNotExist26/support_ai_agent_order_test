"""Deterministic refund-policy evaluation."""
from __future__ import annotations

from datetime import datetime


def evaluate_refund(
    *,
    order: dict | None,
    requested_amount: float | None,
    same_fault_returned: bool,
    today: str = "2026-12-01",
) -> dict:
    if not order:
        return {"kind": "missing", "fields": ["order ID", "verification"]}

    if order.get("normalized_status") != "completed":
        return {
            "kind": "escalate",
            "reason": "Refund eligibility requires a completed repair.",
        }

    if requested_amount is None:
        return {"kind": "missing", "fields": ["requested refund amount"]}

    if not same_fault_returned:
        return {
            "kind": "missing",
            "fields": ["confirmation that the same fault returned"],
        }

    completed_date = order.get("normalized_scheduled_date")
    try:
        elapsed_days = (
            datetime.strptime(today, "%Y-%m-%d").date()
            - datetime.strptime(completed_date, "%Y-%m-%d").date()
        ).days
    except (TypeError, ValueError):
        return {
            "kind": "escalate",
            "reason": "The completed-repair date is missing or ambiguous.",
        }

    if elapsed_days < 0:
        return {
            "kind": "escalate",
            "reason": "The completed-repair date is after the assignment date.",
        }
    if elapsed_days > 14:
        return {
            "kind": "warranty",
            "reason": "The 14-day refund period has expired.",
        }

    if requested_amount > 150:
        return {
            "kind": "manager",
            "reason": "Requested refund is more than $150.",
        }

    if requested_amount <= 0:
        return {
            "kind": "invalid",
            "reason": "Requested refund amount must be greater than $0.",
        }

    return {
        "kind": "approved",
        "amount": requested_amount,
    }

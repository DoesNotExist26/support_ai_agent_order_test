"""Booking validation with per-technician capacity and known holiday closures."""
from __future__ import annotations
from datetime import datetime
from typing import Optional
from collections import defaultdict

from app.config import TODAY

WINDOWS = {
    "morning": "8:00-12:00", "8-12": "8:00-12:00", "8:00-12:00": "8:00-12:00",
    "afternoon": "12:00-16:00", "12-16": "12:00-16:00", "12:00-16:00": "12:00-16:00",
    "evening": "16:00-19:00", "16-19": "16:00-19:00", "16:00-19:00": "16:00-19:00",
}
ZONE_A = {"harlow bay central", "eastgate", "marlow heights"}
ZONE_B = {"pinecrest", "old harbor", "fenwick"}
OUT_OF_AREA = {"dunmore", "ashby"}
UNSUPPORTED = {"gas", "commercial", "hvac", "tv", "television", "countertop", "vellmar", "osterby"}
HOLIDAY_CLOSURES = {
    (2026, 12, 24), (2026, 12, 25), (2026, 12, 26), (2026, 12, 27), (2027, 1, 1),
}
TECHNICIANS = [
    {"name": "Tom Alvarez", "zones": {"A"}, "appliances": {"washing machine", "washer", "dryer", "dishwasher"}, "days": {0, 1, 2, 3, 4}},
    {"name": "Grace Lin", "zones": {"A", "B"}, "appliances": {"refrigerator", "fridge", "freezer"}, "days": {0, 1, 2, 3, 4, 5}},
    {"name": "Dev Patel", "zones": {"A", "B"}, "appliances": {"oven", "cooktop", "microwave", "built-in microwave"}, "days": {1, 2, 3, 4, 5}},
    {"name": "Sam Okafor", "zones": {"A", "B"}, "appliances": {"all"}, "days": {0, 1, 2, 3}},
]
MAX_JOBS_PER_TECH_WINDOW = 2


def _normalise_window(raw: str) -> Optional[str]:
    return WINDOWS.get((raw or "").strip().lower())


def _detect_zone(address: str) -> Optional[str]:
    addr = (address or "").lower()
    for z in OUT_OF_AREA:
        if z in addr:
            return "OUT"
    for z in ZONE_A:
        if z in addr:
            return "A"
    for z in ZONE_B:
        if z in addr:
            return "B"
    return None


def _is_supported(appliance: str, brand: str) -> bool:
    text = f"{appliance} {brand}".lower()
    return not any(b in text for b in UNSUPPORTED)


def _matches(tech_apps: set, appliance: str) -> bool:
    if "all" in tech_apps:
        return True
    a = (appliance or "").lower()
    return any(k in a or a in k for k in tech_apps)


def _eligible(zone: str, appliance: str, visit) -> list:
    wd = visit.weekday()
    return [t for t in TECHNICIANS if zone in t["zones"] and wd in t["days"] and _matches(t["appliances"], appliance)]


def _assign_technician(eligible: list, visit_date: str, window: str, existing: list | None) -> Optional[str]:
    """Pick first eligible tech with remaining capacity in this window."""
    counts: dict[str, int] = defaultdict(int)
    for b in existing or []:
        if (b.get("visit_date") or b.get("visitDate")) != visit_date:
            continue
        b_window = _normalise_window(b.get("time_window") or b.get("timeWindow") or "")
        if b_window != window:
            continue
        assigned = b.get("assigned_technician") or b.get("assignedTechnician")
        if assigned:
            counts[assigned] += 1
        else:
            # Legacy bookings without assignment still consume a generic slot
            counts["__unassigned__"] += 1
    for tech in eligible:
        if counts[tech["name"]] < MAX_JOBS_PER_TECH_WINDOW:
            return tech["name"]
    return None


def validate_booking(
    customer_name: str,
    phone: str,
    full_address: str,
    appliance_type: str,
    brand: str,
    fault_description: str,
    visit_date: str,
    time_window: str,
    conversation_id: str,
    existing_bookings: list | None = None,
) -> dict:
    missing = []
    if not (customer_name or "").strip():
        missing.append("full name")
    if not (phone or "").strip():
        missing.append("phone number")
    if not (full_address or "").strip():
        missing.append("full address including neighbourhood")
    if not (appliance_type or "").strip():
        missing.append("appliance type")
    if not (brand or "").strip():
        missing.append("brand")
    if not (fault_description or "").strip():
        missing.append("fault description")
    if not (visit_date or "").strip():
        missing.append("preferred date (YYYY-MM-DD)")
    if not (time_window or "").strip():
        missing.append("visit window (morning, afternoon, or evening)")
    if missing:
        return {"kind": "missing", "fields": missing}

    # Idempotency: already booked this conversation
    for b in existing_bookings or []:
        if b.get("conversation_id") == conversation_id:
            return {
                "kind": "confirmed",
                "booking": b,
                "zone": b.get("zone") or "A",
                "same_day": False,
                "eligible_technicians": b.get("eligible_technicians") or [],
                "already_exists": True,
            }

    zone = _detect_zone(full_address)
    if zone == "OUT":
        return {
            "kind": "not-supported",
            "message": "Tidewell no longer serves Dunmore or Ashby. Existing warranty claims in those areas are handled by the office case by case.",
        }
    if zone is None:
        return {"kind": "handoff", "reason": "Could not determine service zone from the address provided."}

    if not _is_supported(appliance_type, brand):
        return {
            "kind": "not-supported",
            "message": "We do not repair gas appliances, commercial equipment, small countertop appliances, HVAC, TVs, or the brands Vellmar / Osterby. Please contact the office if you need further help.",
        }

    window = _normalise_window(time_window)
    if not window:
        return {"kind": "missing", "fields": ["visit window (morning, afternoon, or evening)"]}

    try:
        visit = datetime.strptime(visit_date.strip(), "%Y-%m-%d").date()
    except ValueError:
        return {"kind": "cannot-book", "message": "Please provide the preferred date in YYYY-MM-DD format."}

    today = datetime.strptime(TODAY, "%Y-%m-%d").date()
    if visit < today:
        return {"kind": "cannot-book", "message": "The preferred date is in the past. Please choose a future date."}
    if visit.weekday() == 6:
        return {"kind": "cannot-book", "message": "We do not offer visits on Sundays. Please choose Monday to Saturday."}
    if visit.weekday() == 5 and window == "16:00-19:00":
        return {"kind": "cannot-book", "message": "Evening visits are not available on Saturdays. Please choose morning or afternoon."}
    if (visit.year, visit.month, visit.day) in HOLIDAY_CLOSURES:
        return {
            "kind": "handoff",
            "reason": f"Requested date {visit_date} falls on a known holiday closure.",
        }
    if visit == today:
        return {
            "kind": "handoff",
            "reason": "Same-day booking requires live technician availability check before 10:00.",
        }

    try:
        from app.tools.order_lookup import load_orders

        known_open_date = any(
            order.normalized_status == "scheduled"
            and order.normalized_scheduled_date == visit_date.strip()
            for order in load_orders()
        )
    except Exception:
        return {
            "kind": "handoff",
            "reason": "Booking availability data could not be read safely.",
        }
    if not known_open_date:
        return {
            "kind": "handoff",
            "reason": "The supplied records do not establish whether the requested date is an open service date.",
        }

    eligible = _eligible(zone, appliance_type, visit)
    if not eligible:
        return {
            "kind": "cannot-book",
            "message": "No technician is available for that appliance and zone on the requested day. Please choose another day or contact the office.",
        }

    capacity_records = list(existing_bookings or [])
    try:
        from app.tools.order_lookup import load_orders

        for order in load_orders():
            if order.normalized_status != "scheduled":
                continue
            if order.normalized_scheduled_date != visit_date.strip():
                continue
            source_window = _normalise_window(order.time_window)
            if source_window != window:
                continue
            capacity_records.append({
                "visit_date": order.normalized_scheduled_date,
                "time_window": source_window,
                "assigned_technician": order.technician,
            })
    except Exception:
        # Capacity cannot be established safely if source orders cannot be read.
        return {
            "kind": "handoff",
            "reason": "Scheduled-order availability data could not be read safely.",
        }

    assigned = _assign_technician(eligible, visit_date.strip(), window, capacity_records)
    if not assigned:
        return {
            "kind": "cannot-book",
            "message": "That time window is fully booked for eligible technicians. Please choose another window or another day.",
        }

    booking = {
        "conversation_id": conversation_id,
        "customer_name": customer_name.strip(),
        "phone": phone.strip(),
        "full_address": full_address.strip(),
        "appliance_type": appliance_type.strip(),
        "brand": brand.strip(),
        "fault_description": fault_description.strip(),
        "visit_date": visit_date.strip(),
        "time_window": window,
        "note": None,
        "assigned_technician": assigned,
        "eligible_technicians": [t["name"] for t in eligible],
        "zone": zone,
    }
    return {
        "kind": "confirmed",
        "booking": booking,
        "zone": zone,
        "same_day": False,
        "eligible_technicians": [t["name"] for t in eligible],
    }

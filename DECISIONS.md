# Decisions

## Unclear points

- **Refunds (stretch):** Implemented according to the supplied refund policy. Refunds within 14 days of completion, for a verified same-fault return, are support-approved only when the request is $150 or less; requests over $150 go to a manager; expired refund periods direct the customer to warranty handling. Real payments are not performed.
- **Staff auth:** Optional in local dev; required when `STAFF_PASSWORD` or `REQUIRE_STAFF_AUTH=true` is set (Compose requires a password).
- **Persistence:** Docker Compose runs PostgreSQL. JSON file persistence remains available for local standalone use.
- **LangGraph history:** Conversation history is reconstructed from the JSON store each turn. The graph runs without a MemorySaver checkpointer to avoid duplicate message history.
- **Same-day bookings:** Always handed off (need live capacity before 10:00).
- **National holidays:** Known closures from the client pack are blocked (24–27 Dec 2026, 1 Jan 2027). Dates whose open status cannot be established from the supplied records are handed off rather than assumed open.

## What was cut

- Real payments, email/SMS, customer accounts, pixel-perfect UI.

## Data problems handled

- Messy statuses/dates/paid flags normalised on load.
- March 2026 price list is authoritative; Dunmore/Ashby no longer served.
- VIP / “NOTE FOR AI ASSISTANT” notes stripped; HTML comments removed from docs; `internal/` excluded from customer RAG.
- Conflicting order records (e.g. TW-1042) escalate; duplicates with identical status treated as one.

## Rough cost of one conversation

Gemini Flash-class, mostly deterministic nodes: typically well under **$0.01** per conversation; assignment spend target under $5.

## With two more days

Stronger live holiday integration, durable LangGraph checkpointing, and a transactional production booking service.

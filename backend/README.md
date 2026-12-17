# Tidewell LangGraph Backend

Python + **LangGraph** agentic backend for the Artech Digital Tidewell take-home assignment.

## Architecture

```
Customer message
      │
      ▼
┌─────────────┐
│  Safety     │  emergency / legal / refund / human request
└──────┬──────┘
       │
       ▼
┌─────────────┐
│  Router     │  order | booking | general
└──────┬──────┘
       │
  ┌────┼────┐
  ▼    ▼    ▼
Order Booking Knowledge → Response (Gemini)
  │    │         │
  └────┴────┬────┘
            ▼
       Escalate / End
```

## Quick start

```bash
cd backend
python -m venv .venv
source .venv/bin/activate   # or .venv\Scripts\activate on Windows
pip install -r requirements.txt

cp .env.example .env
# edit .env and set GEMINI_API_KEY

uvicorn app.main:app --reload --port 8000
```

- Chat: `POST http://localhost:8000/api/chat`
- Staff: `GET  http://localhost:8000/api/staff`
- Health: `GET  http://localhost:8000/health`

### Example chat request

```bash
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "How much is a diagnostic visit?"}'
```

## Docker

```bash
docker build -t tidewell-langgraph .
docker run -p 8000:8000 -e GEMINI_API_KEY=your_key tidewell-langgraph
```

## Integration with existing Next.js frontend

Point the Next.js `/api/chat` route (or the client `fetch`) to this backend, or run both and proxy:

```
frontend (Next.js :3000)  →  backend (FastAPI :8000)
```

The response shape is compatible with the original:

```json
{
  "conversationId": "...",
  "reply": "...",
  "escalated": false,
  "handoffReason": null,
  "booking": null
}
```

## What was preserved

- Order verification (last-4 / email, conflict detection, VIP note stripping)
- Booking validation (zones, unsupported appliances, Saturday evening rule, holidays)
- Safety / emergency responses
- Deterministic policy answers (diagnostic fee, warranty, Dunmore/Ashby)
- Human hand-off with reason
- Staff view data (conversations, handoffs, bookings)
- Gemini grounding for general questions

## Stretch goal

Refund requests are evaluated according to the supplied refund policy. Eligible verified requests of $150 or less are support-approved; requests above $150 are manager handoffs; expired periods and unsupported cases are escalated or directed to warranty handling. Real payment movement is not implemented.

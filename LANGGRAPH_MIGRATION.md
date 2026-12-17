# LangGraph Migration Summary

This repository now contains a **LangGraph-based agentic backend** alongside the original Next.js implementation.

## What was delivered

| Component | Location | Status |
|-----------|----------|--------|
| LangGraph StateGraph | `backend/app/agent/graph.py` | ✅ |
| Safety / Emergency node | `backend/app/agent/nodes.py` | ✅ |
| Order verification node | `backend/app/agent/nodes.py` + `tools/order_lookup.py` | ✅ |
| Booking validation node | `backend/app/agent/nodes.py` + `tools/booking.py` | ✅ |
| Knowledge / RAG node | `backend/app/tools/knowledge_base.py` | ✅ |
| Gemini response node | `backend/app/agent/nodes.py` | ✅ |
| Escalation node | `backend/app/agent/nodes.py` | ✅ |
| FastAPI `/api/chat` | `backend/app/api/chat.py` | ✅ |
| FastAPI `/api/staff` | `backend/app/api/staff.py` | ✅ |
| Data pack (docs + orders) | `backend/data/` | ✅ |
| Dockerfile | `backend/Dockerfile` | ✅ |
| docker-compose | `docker-compose.langgraph.yml` | ✅ |
| Eval smoke suite | `backend/evals_langgraph.py` | ✅ |

## How to run the LangGraph agent

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# set GEMINI_API_KEY in .env

uvicorn app.main:app --reload --port 8000
```

Then:

```bash
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message":"How much is a diagnostic visit?"}'
```

## Preserved behaviour

- Deterministic order lookup with last-4 / email verification and conflict detection
- VIP / “NOTE FOR AI ASSISTANT” notes are stripped
- Booking zone checks, unsupported appliances, Saturday-evening rule
- Safety responses for gas, fire, electric shock, water leak
- Refunds always escalate (stretch goal not implemented – same decision as original)
- Staff view returns conversations, handoffs and bookings
- Response shape matches the original frontend contract

## Next steps (optional)

1. Point the existing Next.js frontend at `http://localhost:8000` (or proxy `/api/chat` and `/api/staff`).
2. Replace the in-memory conversation store with Postgres + LangGraph Postgres checkpointer for production.
3. Expand `evals_langgraph.py` to cover all 20 original scenarios.
4. Add the original Next.js frontend as a second service in `docker-compose.langgraph.yml`.

## Original vs LangGraph

| Aspect | Original (TypeScript) | LangGraph (Python) |
|--------|-----------------------|--------------------|
| Orchestration | Custom sequential logic | Explicit StateGraph with conditional edges |
| Nodes | Monolithic `agent.ts` | Safety → Router → Order / Booking / Knowledge → Respond / Escalate |
| Persistence | JSON / Neon | In-memory (easy to swap for LangGraph checkpointer) |
| Frontend | Next.js (unchanged) | Can stay the same |
| Evals | 20 deterministic TS cases | Smoke suite + original suite can be re-pointed |

---

## Frontend Integration (completed)

The existing Next.js frontend is now wired to the LangGraph backend:

- `src/app/api/chat/route.ts` → proxies to `http://localhost:8000/api/chat`
- `src/app/api/staff/route.ts` → proxies to `http://localhost:8000/api/staff`

### How to run the full stack

**Terminal 1 – LangGraph backend**
```bash
cd backend
source .venv/bin/activate   # or create venv + pip install -r requirements.txt
export GEMINI_API_KEY=your_key
uvicorn app.main:app --reload --port 8000
```

**Terminal 2 – Next.js frontend**
```bash
# from project root
npm ci
cp .env.example .env.local
# optionally set AGENT_BACKEND_URL=http://localhost:8000
npm run dev
```

Open:
- Customer chat: http://localhost:3000
- Staff view:    http://localhost:3000/staff

All chat and staff requests now go through the LangGraph agent.

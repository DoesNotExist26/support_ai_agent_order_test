# Audit remediation (latest)

## Critical (P0)
1. **PII redaction crash** – removed unsupported `\p{Lu}` / `\p{L}` escapes; uses `[^\W\d_]+`.
2. **Unified Docker Compose** – root `compose.yaml` runs backend + frontend; frontend uses `AGENT_BACKEND_URL=http://backend:8000`.
3. **Eval targets LangGraph** – `npm run eval` runs `python backend/evals_langgraph.py` (20 scenarios).
4. **Order verification** – no arbitrary 4-digit extraction from conversation; only email, full phone, labelled last-4, or standalone 4-digit message.
5. **Document security** – HTML comments stripped; `internal/` excluded from customer retrieval; system prompt forbids following document instructions.

## High (P1)
6. **Water-leak** – deterministic safety reply + handoff (does not fall through to LLM).
7. **Holidays** – 24–27 Dec 2026 and 1 Jan 2027 blocked per holiday-closures.md / booking guide.
8. **Brand required**, **eligible-tech capacity**, **fail-closed staff auth** in compose.

## Explicit limitations
- JSON persistence = single process.
- True national-holiday calendar beyond the client pack is not available; known closures are enforced.
- Concurrent booking capacity needs DB transactions for multi-worker production.

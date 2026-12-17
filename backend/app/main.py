"""FastAPI entrypoint for the LangGraph Tidewell agent."""
import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.chat import router as chat_router
from app.api.staff import router as staff_router

app = FastAPI(
    title="Tidewell LangGraph Support Agent",
    description="LangGraph-based agentic backend for the Artech Digital Tidewell assignment",
    version="1.0.0",
)

# Restrict CORS in production; allow local frontend by default
_frontend = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", _frontend).split(",") if o.strip()]
if os.getenv("ALLOW_ALL_CORS", "").lower() in {"1", "true", "yes"}:
    _origins = ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(chat_router, prefix="/api")
app.include_router(staff_router, prefix="/api")


@app.get("/health")
async def health():
    return {"status": "ok", "agent": "langgraph"}

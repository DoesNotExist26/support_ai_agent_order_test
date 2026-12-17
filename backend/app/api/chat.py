"""Chat API – drop-in replacement for the original /api/chat."""
from __future__ import annotations
import uuid
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from langchain_core.messages import HumanMessage, AIMessage

from app.agent.graph import get_agent
from app.agent.state import AgentState
from app.database.store import append_message, add_handoff, add_booking, add_refund, get_all

router = APIRouter()


class ChatRequest(BaseModel):
    message: str
    conversationId: Optional[str] = None


class ChatResponse(BaseModel):
    conversationId: str
    reply: str
    escalated: bool = False
    handoffReason: Optional[str] = None
    booking: Optional[dict] = None


@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    if not req.message or not req.message.strip():
        raise HTTPException(400, "message is required")

    conversation_id = req.conversationId or str(uuid.uuid4())

    # Load prior messages from persistent store
    all_data = get_all()
    history = []
    for c in all_data["conversations"]:
        if c["id"] == conversation_id:
            history = c.get("messages", [])
            break

    lg_messages = []
    for m in history:
        role = m.get("role", "")
        content = m.get("content", "")
        if role == "user":
            lg_messages.append(HumanMessage(content=content))
        else:
            lg_messages.append(AIMessage(content=content))
    lg_messages.append(HumanMessage(content=req.message.strip()))

    agent = get_agent()
    config = {"configurable": {"thread_id": conversation_id}}

    initial: AgentState = {
        "messages": lg_messages,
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

    result = await agent.ainvoke(initial, config)

    reply = result.get("reply") or "I’m having trouble answering that. Let me hand you to the office."
    escalated = bool(result.get("escalated") or result.get("needs_handoff"))
    handoff_reason = result.get("handoff_reason")
    booking = result.get("booking")

    # Persist
    append_message(conversation_id, "user", req.message.strip())
    append_message(conversation_id, "assistant", reply)

    if escalated and handoff_reason:
        add_handoff(conversation_id, handoff_reason)

    if booking:
        booking = add_booking(booking)

    refund = result.get("refund")
    if refund:
        add_refund(refund)

    return ChatResponse(
        conversationId=conversation_id,
        reply=reply,
        escalated=escalated,
        handoffReason=handoff_reason,
        booking=booking,
    )


def get_all_conversations() -> dict:
    return get_all()

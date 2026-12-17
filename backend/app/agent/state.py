from typing import Annotated, Any, Optional
from typing_extensions import TypedDict
from langgraph.graph.message import add_messages
from pydantic import BaseModel, Field


class AgentState(TypedDict):
    """LangGraph state for the Tidewell support agent."""
    messages: Annotated[list, add_messages]
    conversation_id: str
    # Routing / control flags
    intent: Optional[str]          # "order" | "booking" | "refund" | "emergency" | "policy" | "general" | "escalate"
    needs_handoff: bool
    handoff_reason: Optional[str]
    # Tool results
    order_result: Optional[dict]
    booking_result: Optional[dict]
    knowledge_context: Optional[str]
    # Final
    reply: Optional[str]
    booking: Optional[dict]
    refund: Optional[dict]
    escalated: bool


class Message(BaseModel):
    id: str
    conversation_id: str
    speaker: str  # "customer" | "assistant"
    text: str
    created_at: str


class Booking(BaseModel):
    id: Optional[str] = None
    conversation_id: str
    customer_name: str
    phone: str
    full_address: str
    appliance_type: str
    brand: str
    fault_description: str
    visit_date: str
    time_window: str
    note: Optional[str] = None
    created_at: Optional[str] = None


class Handoff(BaseModel):
    id: Optional[str] = None
    conversation_id: str
    summary: str
    created_at: Optional[str] = None

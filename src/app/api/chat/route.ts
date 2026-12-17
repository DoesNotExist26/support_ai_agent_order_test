/**
 * Next.js API route that proxies to the LangGraph FastAPI backend.
 * Keeps the original frontend contract while using the new agent.
 */
export const runtime = "nodejs";

const BACKEND_URL =
  process.env.AGENT_BACKEND_URL ||
  process.env.NEXT_PUBLIC_AGENT_BACKEND_URL ||
  "http://localhost:8000";

export async function POST(request: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Send a valid message to continue." }, { status: 400 });
  }

  if (typeof payload !== "object" || payload === null) {
    return Response.json({ error: "Send a valid message to continue." }, { status: 400 });
  }

  const body = payload as Record<string, unknown>;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const conversationId =
    typeof body.conversationId === "string" ? body.conversationId : undefined;

  if (!message) {
    return Response.json({ error: "Message cannot be blank." }, { status: 400 });
  }
  if (message.length > 4000) {
    return Response.json({ error: "Message is too long." }, { status: 413 });
  }

  try {
    const res = await fetch(`${BACKEND_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        conversationId,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error("LangGraph backend error:", res.status, text);
      return Response.json(
        { error: "The support agent is temporarily unavailable. Please try again." },
        { status: 503 },
      );
    }

    const data = await res.json();

    return Response.json({
      conversationId: data.conversationId,
      reply: data.reply,
      escalated: data.escalated ?? false,
      handoffReason: data.handoffReason ?? null,
      booking: data.booking ?? null,
    });
  } catch (err) {
    console.error("Failed to reach LangGraph backend:", err);
    return Response.json(
      {
        error:
          "Could not reach the support agent. Make sure the LangGraph backend is running on port 8000.",
      },
      { status: 503 },
    );
  }
}

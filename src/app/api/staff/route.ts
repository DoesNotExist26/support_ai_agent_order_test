/**
 * Next.js staff API that proxies to the LangGraph FastAPI backend.
 */
export const runtime = "nodejs";

import { timingSafeEqual } from "node:crypto";

const BACKEND_URL =
  process.env.AGENT_BACKEND_URL ||
  process.env.NEXT_PUBLIC_AGENT_BACKEND_URL ||
  "http://localhost:8000";

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function authorize(request: Request): Response | undefined {
  if (process.env.NODE_ENV !== "production") return undefined;

  const username = process.env.STAFF_USERNAME;
  const password = process.env.STAFF_PASSWORD;
  if (!username || !password) {
    return Response.json({ error: "Staff access is not configured." }, { status: 503 });
  }

  const authorization = request.headers.get("authorization") ?? "";
  const [scheme, encoded] = authorization.split(" ", 2);
  if (scheme?.toLowerCase() !== "basic" || !encoded) {
    return Response.json(
      { error: "Staff sign-in is required." },
      {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="Tidewell staff", charset="UTF-8"' },
      },
    );
  }

  let credentials: string;
  try {
    credentials = Buffer.from(encoded, "base64").toString("utf8");
  } catch {
    credentials = "";
  }
  const separator = credentials.indexOf(":");
  const providedUsername = separator >= 0 ? credentials.slice(0, separator) : "";
  const providedPassword = separator >= 0 ? credentials.slice(separator + 1) : "";
  if (!safeEqual(providedUsername, username) || !safeEqual(providedPassword, password)) {
    return Response.json({ error: "Username or password is not correct." }, { status: 401 });
  }
}

export async function GET(request: Request): Promise<Response> {
  const unauthorized = authorize(request);
  if (unauthorized) return unauthorized;

  try {
    const headers: HeadersInit = {};
    const auth = request.headers.get("authorization");
    if (auth) headers["Authorization"] = auth;

    const res = await fetch(`${BACKEND_URL}/api/staff`, {
      method: "GET",
      headers,
    });

    if (!res.ok) {
      console.error("LangGraph staff backend error:", res.status);
      return Response.json(
        { error: "Staff records are temporarily unavailable." },
        { status: 503 },
      );
    }

    const data = await res.json();

    // Adapt backend shape to what the existing staff page expects
    const conversations = (data.conversations || []).map((c: any) => ({
      id: c.id,
      createdAt: c.createdAt || c.created_at || new Date().toISOString(),
      messages: (c.messages || []).map((m: any) => ({
        speaker: m.role === "user" || m.speaker === "customer" ? "customer" : "assistant",
        text: m.content || m.text || "",
        createdAt: m.createdAt || new Date().toISOString(),
      })),
      handoffs: (data.handoffs || [])
        .filter((h: any) => h.conversation_id === c.id || h.conversationId === c.id)
        .map((h: any) => ({
          summary: h.summary || h.handoff_reason || "",
          createdAt: h.created_at || h.createdAt || new Date().toISOString(),
        })),
      bookings: (data.bookings || [])
        .filter((b: any) => b.conversation_id === c.id || b.conversationId === c.id)
        .map((b: any) => ({
          customerName: b.customer_name || b.customerName || "",
          phone: b.phone || "",
          fullAddress: b.full_address || b.fullAddress || "",
          applianceType: b.appliance_type || b.applianceType || "",
          brand: b.brand || "",
          faultDescription: b.fault_description || b.faultDescription || "",
          visitDate: b.visit_date || b.visitDate || "",
          timeWindow: b.time_window || b.timeWindow || "",
          note: b.note,
        })),
      refunds: (data.refunds || [])
        .filter((r: any) => r.conversation_id === c.id || r.conversationId === c.id)
        .map((r: any) => ({
          orderId: r.order_id || r.orderId || "",
          amount: r.amount,
          status: r.status || "",
          reason: r.reason || "",
        })),
    }));

    return Response.json({ conversations });
  } catch (err) {
    console.error("Failed to reach LangGraph staff backend:", err);
    return Response.json(
      {
        error:
          "Could not reach the support agent. Make sure the LangGraph backend is running on port 8000.",
      },
      { status: 503 },
    );
  }
}

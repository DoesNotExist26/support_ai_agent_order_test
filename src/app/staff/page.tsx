"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface StaffMessage {
  speaker: "customer" | "assistant";
  text: string;
  createdAt: string;
}

interface StaffConversation {
  id: string;
  createdAt: string;
  messages: StaffMessage[];
  handoffs: { summary: string; createdAt: string }[];
  bookings: {
    customerName: string;
    phone: string;
    fullAddress: string;
    applianceType: string;
    brand: string;
    faultDescription: string;
    visitDate: string;
    timeWindow: string;
    note?: "warranty";
  }[];
  refunds: {
    orderId: string;
    amount: number;
    status: string;
    reason: string;
  }[];
}

export default function StaffPage() {
  const [conversations, setConversations] = useState<StaffConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loginRequired, setLoginRequired] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/staff")
      .then(async (response) => {
        if (response.status === 401) {
          if (active) setLoginRequired(true);
          return;
        }
        const result: unknown = await response.json();
        if (!response.ok || typeof result !== "object" || result === null ||
          !Array.isArray((result as Record<string, unknown>).conversations)) {
          throw new Error("Staff records are unavailable.");
        }
        if (active) setConversations((result as { conversations: StaffConversation[] }).conversations);
      })
      .catch(() => {
        if (active) setError("Staff records are temporarily unavailable.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSigningIn(true);
    setError("");
    try {
      const authorization = `Basic ${window.btoa(`${username}:${password}`)}`;
      const response = await fetch("/api/staff", { headers: { authorization } });
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null ||
        !Array.isArray((result as Record<string, unknown>).conversations)) {
        setError(response.status === 401 ? "Username or password is not correct." : "Staff records are temporarily unavailable.");
        return;
      }
      setConversations((result as { conversations: StaffConversation[] }).conversations);
      setLoginRequired(false);
      setPassword("");
    } catch {
      setError("Staff records are temporarily unavailable.");
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <main className="page-shell">
      <header className="topbar">
        <p className="wordmark">Tidewell <span>Appliance Repair</span></p>
        <Link className="staff-link" href="/">Customer chat</Link>
      </header>
      <section className="staff-surface" aria-labelledby="page-title">
        <p className="eyebrow">Office</p>
        <h1 id="page-title">Conversations</h1>
        {loading ? <p className="empty-state">Loading conversations…</p> : null}
        {!loading && loginRequired ? (
          <form className="staff-login" onSubmit={signIn}>
            <label htmlFor="staff-username">Username</label>
            <input id="staff-username" autoComplete="username" value={username}
              onChange={(event) => setUsername(event.target.value)} required />
            <label htmlFor="staff-password">Password</label>
            <input id="staff-password" type="password" autoComplete="current-password" value={password}
              onChange={(event) => setPassword(event.target.value)} required />
            {error ? <p className="error-message" role="alert">{error}</p> : null}
            <button type="submit" disabled={signingIn}>{signingIn ? "Signing in" : "Sign in"}</button>
          </form>
        ) : null}
        {error ? <p className="error-message" role="alert">{error}</p> : null}
        {!loading && !loginRequired && !error && conversations.length === 0 ?
          <p className="empty-state">No conversations yet.</p> : null}
        {!loginRequired ? <div className="conversation-list">
          {conversations.map((conversation) => (
            <article className="conversation-entry" key={conversation.id}>
              <h2>Conversation {conversation.id}</h2>
              <p className="entry-date">Started {new Date(conversation.createdAt).toLocaleString()}</p>
              <div className="staff-transcript">
                {conversation.messages.map((item, index) => (
                  <p key={`${index}-${item.speaker}`}>
                    <strong>{item.speaker === "customer" ? "Customer" : "Assistant"}:</strong> {item.text}
                  </p>
                ))}
              </div>
              {conversation.handoffs.map((handoff, index) => (
                <section className="staff-record" key={`${handoff.createdAt}-${index}`}>
                  <h3>Human handoff</h3>
                  <p>{handoff.summary}</p>
                </section>
              ))}
              {conversation.bookings.map((booking, index) => (
                <section className="staff-record" key={`${booking.visitDate}-${index}`}>
                  <h3>Booking</h3>
                  <p>{booking.customerName} · {booking.phone} · {booking.fullAddress}</p>
                  <p>{booking.applianceType} ({booking.brand}) · {booking.faultDescription}</p>
                  <p>{booking.visitDate} · {booking.timeWindow}{booking.note ? ` · ${booking.note}` : ""}</p>
                </section>
              ))}
              {conversation.refunds?.map((refund, index) => (
                <section className="staff-record" key={`${refund.orderId}-${index}`}>
                  <h3>Refund</h3>
                  <p>{refund.orderId} · ${Number(refund.amount).toFixed(2)} · {refund.status}</p>
                  {refund.reason ? <p>{refund.reason}</p> : null}
                </section>
              ))}
            </article>
          ))}
        </div> : null}
      </section>
    </main>
  );
}
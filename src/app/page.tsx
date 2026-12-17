"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";

interface ChatMessage {
  speaker: "customer" | "assistant";
  text: string;
}

export default function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [message, setMessage] = useState("");
  const [conversationId, setConversationId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text || busy) return;

    setMessages((current) => [...current, { speaker: "customer", text }]);
    setMessage("");
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId, message: text }),
      });
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null ||
        typeof (result as Record<string, unknown>).reply !== "string" ||
        typeof (result as Record<string, unknown>).conversationId !== "string") {
        throw new Error("Chat request failed.");
      }
      const data = result as { conversationId: string; reply: string };
      setConversationId(data.conversationId);
      setMessages((current) => [...current, { speaker: "assistant", text: data.reply }]);
    } catch {
      setError("Your message could not be sent. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page-shell">
      <header className="topbar">
        <p className="wordmark">Tidewell <span>Appliance Repair</span></p>
        <Link className="staff-link" href="/staff">Staff view</Link>
      </header>
      <section className="chat-surface" aria-labelledby="page-title">
        <div className="chat-heading">
          <p className="eyebrow">Customer support</p>
          <h1 id="page-title">How can we help?</h1>
        </div>
        <div className="transcript" aria-live="polite" aria-label="Conversation">
          {messages.length === 0 ? <p className="empty-state">Send a message to get started.</p> :
            messages.map((item, index) => (
              <div className={`message message-${item.speaker}`} key={`${index}-${item.speaker}`}>
                <p className="message-label">{item.speaker === "customer" ? "You" : "Tidewell support"}</p>
                <p className="message-text">{item.text}</p>
              </div>
            ))}
        </div>
        <form className="composer" onSubmit={sendMessage}>
          <label className="visually-hidden" htmlFor="message">Message</label>
          <textarea id="message" name="message" placeholder="Write your message" rows={2}
            value={message} onChange={(event) => setMessage(event.target.value)} disabled={busy} />
          <button type="submit" disabled={busy || !message.trim()}>{busy ? "Sending" : "Send"}</button>
        </form>
        {error ? <p className="error-message" role="alert">{error}</p> : null}
      </section>
    </main>
  );
}
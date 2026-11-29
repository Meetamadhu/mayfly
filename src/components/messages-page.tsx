"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";

type Message = { id: string; name: string; email: string; message: string; createdAt: string; read: boolean };

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A mailto link that opens a reply; the address is checked again so a saved value can't become another kind of link. */
function replyHref(m: Message) {
  if (!/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(m.email)) return null;
  return `mailto:${m.email}?subject=${encodeURIComponent("Re: your message to Mayfly")}`;
}

/** Messages from the Contact us page (admins only): newest first, unread marked, reply by email, mark read, delete. */
export function MessagesPage() {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/admin/messages", { credentials: "include", cache: "no-store" });
        if (response.status === 401) {
          window.location.assign("/admin/login?next=/messages");
          return;
        }
        const body = (await response.json()) as { ok?: boolean; messages?: Message[]; error?: string };
        if (!response.ok || !body.messages) throw new Error(body.error ?? "Could not load the messages.");
        if (!cancelled) setMessages(body.messages);
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not load the messages.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function signOut() {
    await fetch("/api/admin/session", { method: "DELETE", credentials: "include" });
    window.location.assign("/admin/login");
  }

  async function setRead(m: Message, read: boolean) {
    setBusyId(m.id);
    setError(null);
    try {
      const response = await fetch(`/api/admin/messages/${m.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ read }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not update the message.");
      setMessages((list) => list?.map((item) => (item.id === m.id ? { ...item, read } : item)) ?? list);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the message.");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(m: Message) {
    if (!window.confirm(`Delete the message from ${m.name}? This can't be undone.`)) return;
    setBusyId(m.id);
    setError(null);
    try {
      const response = await fetch(`/api/admin/messages/${m.id}`, { method: "DELETE", credentials: "include" });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not delete the message.");
      setMessages((list) => list?.filter((item) => item.id !== m.id) ?? list);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the message.");
    } finally {
      setBusyId(null);
    }
  }

  const unread = messages?.filter((m) => !m.read).length ?? 0;

  return (
    <AppShell active="messages" onSignOut={signOut}>
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Messages</h1>
          <p className="lede">
            What people sent from the <a href="/contact">Contact us</a> page, newest first. Reply opens your email app;
            the newest 200 messages are kept.
          </p>
        </div>
      </section>

      {error ? (
        <p className="ms-error" role="alert">
          {error}
        </p>
      ) : null}

      {messages === null && !error ? <p className="ms-empty">Loading…</p> : null}

      {messages && messages.length === 0 ? (
        <div className="ms-empty">
          <h2>No messages yet</h2>
          <p>
            When someone writes on the <a href="/contact">Contact us</a> page, their message shows up here.
          </p>
        </div>
      ) : null}

      {messages && messages.length > 0 ? (
        <>
          <p className="ms-count" aria-live="polite">
            {messages.length} message{messages.length === 1 ? "" : "s"}
            {unread ? `, ${unread} unread` : ""}
          </p>
          <ul className="ms-list">
            {messages.map((m) => {
              const reply = replyHref(m);
              return (
                <li key={m.id} className="ms-item" data-unread={m.read ? undefined : "true"}>
                  <div className="ms-head">
                    <div className="ms-from">
                      {!m.read ? <span className="ms-dot" aria-label="Unread" /> : null}
                      <strong>{m.name}</strong>
                      <span className="ms-email">{m.email}</span>
                    </div>
                    <time dateTime={m.createdAt}>{when(m.createdAt)}</time>
                  </div>
                  <p className="ms-body">{m.message}</p>
                  <div className="ms-actions">
                    {reply ? (
                      <a className="btn" href={reply} onClick={() => (m.read ? undefined : void setRead(m, true))}>
                        Reply by email
                      </a>
                    ) : null}
                    <button type="button" className="secondary" disabled={busyId === m.id} onClick={() => void setRead(m, !m.read)}>
                      {m.read ? "Mark unread" : "Mark read"}
                    </button>
                    <button type="button" className="secondary ms-delete" disabled={busyId === m.id} onClick={() => void remove(m)}>
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </AppShell>
  );
}

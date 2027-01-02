"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { adminChanged, adminGet } from "@/components/admin-frame";
import { ChatThread } from "@/components/chat-thread";
import type { ChatMessage } from "@/lib/chats";

type Row = { userId: string; name: string; email: string | null; unread: number; here: boolean; last: ChatMessage };

const POLL_MS = 4_000;
const ago = (iso: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 1 ? "Now" : minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/**
 * Messages → Live chat: every conversation on the left, the open one on the right. In the corner of the admin pages
 * (admin-chat-widget.tsx) the styles show one at a time: the list, or the conversation picked from it.
 */
export function AdminChat() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [thread, setThread] = useState<{ userId: string; messages: ChatMessage[]; clientRead: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);
  wanted.current = open;

  const load = useCallback(async () => {
    const id = wanted.current;
    try {
      if (id) {
        const body = await adminGet<{ messages: ChatMessage[]; clientRead: string }>(`/api/admin/chats/${encodeURIComponent(id)}`);
        // Another conversation may have been opened while this one was on its way.
        if (wanted.current === id) setThread({ userId: id, ...body });
      }
      const { chats } = await adminGet<{ chats: Row[] }>("/api/admin/chats");
      setRows(chats);
      setError(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The chats didn't load.");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, open]);

  // The numbers in the menu follow what has been read here.
  const unread = rows?.reduce((sum, row) => sum + row.unread, 0);
  useEffect(() => {
    if (unread !== undefined) adminChanged();
  }, [unread]);

  const current = rows?.find((row) => row.userId === open);

  async function send(text: string) {
    const response = await fetch(`/api/admin/chats/${encodeURIComponent(open!)}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: ChatMessage; error?: string } | null;
    if (!body?.ok || !body.message) throw new Error(body?.error ?? "Not sent. Try again.");
    setThread((now) => now && { ...now, messages: [...now.messages, body.message!] });
  }

  async function remove(row: Row) {
    if (!window.confirm(`Delete the whole conversation with ${row.name}? It goes for them too, and can't be undone.`)) return;
    const response = await fetch(`/api/admin/chats/${encodeURIComponent(row.userId)}`, { method: "DELETE", credentials: "include" });
    if (!response.ok) return setError("The conversation wasn't deleted. Try again.");
    setOpen(null);
    setThread(null);
    void load();
  }

  if (error && !rows) return <p className="ms-error" role="alert">{error}</p>;
  if (!rows) return <p className="ms-empty">Loading…</p>;
  if (!rows.length) {
    return (
      <div className="ms-empty">
        <h2>No chats yet</h2>
        <p>Signed-in clients have a chat button in the corner of every page. What they write shows up here.</p>
      </div>
    );
  }
  return (
    <div className="ac-chat" data-open={open ? "1" : undefined}>
      <ul aria-label="Conversations">
        {rows.map((row) => (
          <li key={row.userId}>
            <button
              type="button"
              aria-current={row.userId === open ? "true" : undefined}
              onClick={() => {
                if (row.userId === open) return;
                setThread(null);
                setOpen(row.userId);
              }}
            >
              <span>
                <b>{row.name}</b>
                <small>{ago(row.last.at)}</small>
              </span>
              <span>
                <span className="ac-chat-last">{row.last.from === "team" ? "You: " : ""}{row.last.text}</span>
                {row.unread ? <em>{row.unread}<span className="visually-hidden"> unread</span></em> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <section aria-label={current ? `Chat with ${current.name}` : "Chat"}>
        {current ? (
          <>
            <header>
              <button type="button" className="secondary ac-chat-back" onClick={() => setOpen(null)}>All chats</button>
              <div>
                <b>{current.name}</b>
                <small data-online={current.here ? "1" : undefined}>{current.here ? "Here now" : (current.email ?? "Away")}</small>
              </div>
              <a className="btn secondary" href={`/admin/accounts/${encodeURIComponent(current.userId)}`}>Account</a>
              <button type="button" className="secondary ms-delete" onClick={() => void remove(current)}>Delete</button>
            </header>
            {error ? <p className="ms-error" role="alert">{error}</p> : null}
            <ChatThread key={current.userId} messages={thread?.userId === current.userId ? thread.messages : null} me="team" seenUpTo={thread?.clientRead ?? null} empty="" onSend={send} />
          </>
        ) : (
          <p className="ms-empty">Pick a conversation.</p>
        )}
      </section>
    </div>
  );
}

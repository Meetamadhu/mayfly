"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChatThread } from "@/components/chat-thread";
import type { ChatMessage } from "@/lib/chats";

const OPEN_MS = 4_000;
const CLOSED_MS = 60_000;

/** The chat button in the corner for signed-in people, and the conversation behind it. */
export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const [confirmFirst, setConfirmFirst] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/chat", { credentials: "include", cache: "no-store" }).catch(() => null);
    if (!response?.ok) return;
    const body = (await response.json()) as { messages: ChatMessage[]; teamRead: string | null; online: boolean; confirmFirst?: boolean };
    setMessages(body.messages);
    setSeen(body.teamRead);
    setOnline(body.online);
    setConfirmFirst(body.confirmFirst === true);
    setUnread(0);
  }, []);

  useEffect(() => {
    // From a notification or an email about a reply.
    const url = new URL(window.location.href);
    if (!url.searchParams.has("chat")) return;
    setOpen(true);
    url.searchParams.delete("chat");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }, []);

  useEffect(() => {
    const check = () => {
      if (document.hidden) return;
      if (open) void load();
      else
        void fetch("/api/chat?peek=1", { credentials: "include", cache: "no-store" })
          .then((res) => (res.ok ? res.json() : null))
          .then((body: { unread?: number } | null) => body && setUnread(body.unread ?? 0))
          .catch(() => undefined);
    };
    check();
    const timer = window.setInterval(check, open ? OPEN_MS : CLOSED_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [open, load]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div className="cw" data-open={open ? "1" : undefined}>
      {open ? (
        <section
          className="cw-panel"
          role="dialog"
          aria-label="Chat with Mayfly"
          onKeyDown={(event) => {
            if (event.key === "Escape") close();
          }}
        >
          <header>
            <div>
              <h2>Chat with us</h2>
              <p data-online={online ? "1" : undefined}>{online ? "We're here now" : "We're away. We'll reply here and let you know."}</p>
            </div>
            <button type="button" aria-label="Close chat" onClick={close}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </header>
          <ChatThread
            messages={messages}
            me="client"
            seenUpTo={seen}
            empty="Ask us anything about Mayfly: a preview that won't start, billing, or what to do next."
            instead={
              confirmFirst ? (
                <div className="ct-instead">
                  <p>Confirm your email to chat with us. It takes a minute.</p>
                  <a href={`/signin/confirm?next=${encodeURIComponent(`${window.location.pathname}?chat=1`)}`}>Confirm my email</a>
                </div>
              ) : undefined
            }
            onSend={async (text) => {
              const response = await fetch("/api/chat", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
              const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: ChatMessage; error?: string } | null;
              if (!body?.ok || !body.message) throw new Error(body?.error ?? "Not sent. Check your connection and try again.");
              setMessages((list) => [...(list ?? []), body.message!]);
            }}
          />
        </section>
      ) : null}
      <button ref={button} type="button" className="cw-button" aria-expanded={open} aria-label={open ? "Close chat" : unread ? `Chat with us, ${unread} unread` : "Chat with us"} onClick={() => setOpen((on) => !on)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5" /></svg>
        {unread && !open ? <span>{unread > 9 ? "9+" : unread}</span> : null}
      </button>
    </div>
  );
}

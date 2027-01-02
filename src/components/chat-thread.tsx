"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChatMessage } from "@/lib/chats";

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const day = (iso: string) => {
  const at = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : at.toLocaleDateString(undefined, { day: "numeric", month: "long", year: days > 300 ? "numeric" : undefined });
};

/** One conversation and the box to write in, the same for a client and for the admin. `me` is whose side this is. */
export function ChatThread({
  messages,
  me,
  seenUpTo,
  empty,
  instead,
  onSend,
}: {
  messages: ChatMessage[] | null;
  me: ChatMessage["from"];
  /** The time of the newest message the other side has seen. */
  seenUpTo: string | null;
  empty: string;
  /** Shown in place of the box while this person can't write. */
  instead?: ReactNode;
  /** Throws with a sentence when it wasn't sent, and the words stay in the box. */
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const last = messages?.[messages.length - 1];
  const lastId = last?.id;

  // The newest message in view, unless the person has scrolled up to read older ones.
  const atEnd = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && (atEnd.current || last?.from === me)) el.scrollTop = el.scrollHeight;
  }, [lastId, last?.from, me]);

  async function send() {
    const wanted = text.trim();
    if (!wanted || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await onSend(wanted);
      setText("");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Not sent. Try again.");
    }
    setBusy(false);
    box.current?.focus();
  }

  return (
    <div className="ct">
      <div
        ref={list}
        className="ct-list"
        role="log"
        aria-label="Messages"
        tabIndex={0}
        onScroll={(event) => {
          const el = event.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {messages && !messages.length ? <p className="ct-empty">{empty}</p> : null}
        {messages?.map((message, i) => (
          <div key={message.id}>
            {i === 0 || day(messages[i - 1].at) !== day(message.at) ? <p className="ct-day">{day(message.at)}</p> : null}
            <div className="ct-msg" data-mine={message.from === me ? "1" : undefined}>
              <p>
                <span className="visually-hidden">{message.from === me ? "You: " : message.from === "team" ? "Mayfly: " : "Them: "}</span>
                {message.text}
              </p>
              <small>
                {time(message.at)}
                {message.id === lastId && message.from === me && seenUpTo && seenUpTo >= message.at ? " · Seen" : ""}
              </small>
            </div>
          </div>
        ))}
      </div>
      {problem ? <p className="ct-problem" role="alert">{problem}</p> : null}
      {instead ?? <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={box}
          rows={2}
          aria-label="Your message"
          placeholder="Write a message"
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends, as in other chats; Shift and Enter starts a new line. Not while a word is still being composed.
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Send"}</button>
      </form>}
    </div>
  );
}

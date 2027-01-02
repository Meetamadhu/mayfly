"use client";

import { useEffect, useRef, useState } from "react";
import { AdminChat } from "@/components/admin-chat";
import { useSectionPart } from "@/lib/section-menus";

/**
 * The chat button in the corner of every admin page, with the same conversations as Messages → Live chat behind it. Away
 * while that page has them open already. `waiting` is how many clients are waiting for an answer.
 */
export function AdminChatWidget({ waiting, onMessages }: { waiting: number; onMessages: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const shownThere = useSectionPart("messages") === "chat" && onMessages;

  useEffect(() => {
    if (shownThere) setOpen(false);
  }, [shownThere]);
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);

  if (shownThere) return null;
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div className="cw" data-open={open ? "1" : undefined}>
      {open ? (
        <section
          ref={panel}
          className="cw-panel"
          role="dialog"
          aria-label="Live chat with clients"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") close();
          }}
        >
          <header>
            <div>
              <h2>Live chat</h2>
              <p><a href="/messages#chat">Open the full page</a></p>
            </div>
            <button type="button" aria-label="Close chat" onClick={close}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </header>
          <AdminChat />
        </section>
      ) : null}
      <button
        ref={button}
        type="button"
        className="cw-button"
        aria-expanded={open}
        aria-label={open ? "Close chat" : waiting ? `Live chat, ${waiting} waiting for an answer` : "Live chat"}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5" /></svg>
        {waiting && !open ? <span>{waiting > 9 ? "9+" : waiting}</span> : null}
      </button>
    </div>
  );
}

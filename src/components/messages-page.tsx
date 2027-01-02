"use client";

import { useEffect, useRef, useState } from "react";
import { AdminChat } from "@/components/admin-chat";
import { AppShell } from "@/components/app-shell";
import { adminChanged } from "@/components/admin-frame";
import { showPart, useSectionPart } from "@/lib/section-menus";

type Message = {
  id: string;
  kind?: "contact" | "feedback";
  name: string;
  email: string;
  message: string;
  createdAt: string;
  read: boolean;
  rating?: number;
  page?: string;
};
type Filter = "all" | "unread" | "contact" | "feedback";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "contact", label: "Contact" },
  { id: "feedback", label: "Feedback" },
];
/** Cards on one page: two rows of three on a computer. */
const PAGE_SIZE = 6;
const RATING_WORDS = ["", "Poor", "Fair", "Okay", "Good", "Great"];

const kindOf = (m: Message) => (m.kind === "feedback" ? "feedback" : "contact");
const inFilter = (m: Message, filter: Filter) => filter === "all" || (filter === "unread" ? !m.read : kindOf(m) === filter);

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A mailto link that opens a reply; the address is checked again so a saved value can't become another kind of link. */
function replyHref(m: Message) {
  if (!/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(m.email)) return null;
  return `mailto:${m.email}?subject=${encodeURIComponent("Re: your message to Mayfly")}`;
}

/** The message text, cut to a few lines so the cards match; "Show full message" appears only when some is hidden. */
function MessageText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, open]);

  return (
    <div className="ms-text">
      <p ref={ref} className="ms-body" data-open={open ? "true" : undefined}>
        {text}
      </p>
      {cut ? (
        <button type="button" className="ms-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show full message"}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Messages (admins only): Contact us messages and signed-in users' product feedback, newest first, as cards in two
 * rows with Previous and Next for the rest. Filter by kind, unread marked, reply by email, mark read, delete.
 */
export function MessagesPage() {
  const [messages, setMessages] = useState<Message[] | null>(null);
  // The menu beside the page, or the buttons above the list, pick the filter through the address.
  const part = useSectionPart("messages");
  const filter = (part === "chat" ? "all" : part) as Filter;
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [filter]);
  const gridRef = useRef<HTMLUListElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/admin/messages", { credentials: "include", cache: "no-store" });
        if (response.status === 401) {
          window.location.assign("/signin?tab=admin&next=/messages");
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
    window.location.assign("/signin?tab=admin");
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
      adminChanged();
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
      adminChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the message.");
    } finally {
      setBusyId(null);
    }
  }

  const unread = messages?.filter((m) => !m.read).length ?? 0;
  const shown = messages?.filter((m) => inFilter(m, filter)) ?? [];
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  // Deleting the last card on the last page moves back a page.
  const current = Math.min(page, pages - 1);
  const first = current * PAGE_SIZE;
  const cards = shown.slice(first, first + PAGE_SIZE);

  function goTo(next: number) {
    setPage(next);
    gridRef.current?.focus({ preventScroll: true });
    gridRef.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <AppShell active="messages" onSignOut={signOut}>
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Admin messages</h1>
        </div>
      </section>

      {/* In the Android app, without the menu beside the page. */}
      <nav className="ms-filters" aria-label="Messages">
        <a className="ms-filter" aria-current={part === "chat" ? undefined : "page"} href="#all">Messages</a>
        <a className="ms-filter" aria-current={part === "chat" ? "page" : undefined} href="#chat">Live chat</a>
      </nav>
      {part === "chat" ? <AdminChat /> : null}

      <div hidden={part === "chat"}>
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
          <div className="ms-filters" role="group" aria-label="Show messages">
            {FILTERS.map((item) => {
              const count = messages.filter((m) => inFilter(m, item.id)).length;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={filter === item.id}
                  className="ms-filter"
                  onClick={() => showPart(item.id === "all" ? "/messages" : `/messages#${item.id}`)}
                >
                  {item.label} <span className="ms-filter-count">{count}</span>
                </button>
              );
            })}
          </div>
          {shown.length === 0 ? <p className="ms-empty">{filter === "unread" ? "Nothing unread." : `No ${filter === "feedback" ? "feedback" : "Contact us messages"} yet.`}</p> : null}
          <ul className="ms-list" ref={gridRef} tabIndex={-1} aria-label="Messages">
            {cards.map((m) => {
              const reply = replyHref(m);
              const kind = kindOf(m);
              return (
                <li key={m.id} className="ms-item" data-unread={m.read ? undefined : "true"}>
                  <div className="ms-head">
                    <div className="ms-from">
                      {!m.read ? <span className="ms-dot" aria-label="Unread" /> : null}
                      <span className="ms-kind" data-kind={kind}>
                        {kind === "feedback" ? "Feedback" : "Contact"}
                      </span>
                    </div>
                    <time dateTime={m.createdAt}>{when(m.createdAt)}</time>
                  </div>
                  <div className="ms-who">
                    <strong>{m.name}</strong>
                    <span className="ms-email">{m.email}</span>
                  </div>
                  {kind === "feedback" && typeof m.rating === "number" ? (
                    <p className="ms-rating">
                      <span className="ms-stars" aria-hidden="true">
                        {"★".repeat(m.rating)}
                        <span className="ms-stars-off">{"★".repeat(5 - m.rating)}</span>
                      </span>
                      <span>
                        {m.rating} out of 5 ({RATING_WORDS[m.rating]})
                      </span>
                      {m.page ? <span className="ms-page">on {m.page}</span> : null}
                    </p>
                  ) : null}
                  {m.message ? <MessageText text={m.message} /> : kind === "feedback" ? <p className="ms-body ms-nocomment">No comment.</p> : null}
                  <div className="ms-actions">
                    {reply ? (
                      <a className="btn" href={reply} aria-label={`Reply to ${m.name} by email`} onClick={() => (m.read ? undefined : void setRead(m, true))}>
                        Reply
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
          {pages > 1 ? (
            <nav className="ms-pager" aria-label="Message pages">
              <button type="button" className="secondary" disabled={current === 0} onClick={() => goTo(current - 1)}>
                Previous
              </button>
              <span aria-live="polite">
                {first + 1}–{first + cards.length} of {shown.length}
              </span>
              <button type="button" className="secondary" disabled={current === pages - 1} onClick={() => goTo(current + 1)}>
                Next
              </button>
            </nav>
          ) : null}
        </>
      ) : null}
      </div>
    </AppShell>
  );
}

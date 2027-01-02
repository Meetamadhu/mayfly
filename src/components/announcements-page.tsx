"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminIcon, adminGet } from "@/components/admin-frame";
import { AppShell } from "@/components/app-shell";
import type { Announcement, AudienceId } from "@/lib/announcements";

type Person = { id: string; name: string; email?: string; block: "none" | "unsubscribed" | "unconfirmed" | null; push: boolean; announcedAt?: string; in: AudienceId[] };
type Sent = Omit<Announcement, "queue"> & { left: number };
type View = {
  mail: { ready: boolean; problem?: string };
  audiences: { id: AudienceId; label: string; help: string }[];
  people: Person[];
  sent: Sent[];
};

const count = (n: number) => n.toLocaleString("en-IN");
const people = (n: number) => `${count(n)} ${n === 1 ? "person" : "people"}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
/** The preview speaks to this made-up person. */
const named = (text: string) => text.replace(/\{\{\s*name\s*\}\}/gi, "Asha");

async function post(path: string, body: unknown = {}) {
  const response = await fetch(`/api/admin/announcements${path}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; field?: string } | null;
  if (!json?.ok) throw Object.assign(new Error(json?.error ?? "That didn't work. Try again."), { field: json?.field });
}

function Progress({ item, onDone }: { item: Sent; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const done = item.total - item.left;
  const act = async (action: "stop" | "resume") => {
    setBusy(true);
    setProblem(null);
    try {
      await post(`/${item.id}/${action}`);
      onDone();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn't work.");
    }
    setBusy(false);
  };
  const state = { sending: "Sending", done: "Sent", stopped: "Stopped", held: "On hold" }[item.status];
  return (
    <li>
      <div className="nc-sent-head">
        <div>
          <b>{item.title}</b>
          <small>
            {when(item.createdAt)} · {[item.channels.email && "Email", item.channels.push && "Notification"].filter(Boolean).join(" and ")}
          </small>
        </div>
        <span className="md-pill" data-tone={item.status === "held" ? "o" : item.status === "done" ? undefined : "n"}>{state}</span>
      </div>
      {item.status === "done" ? null : (
        <div className="md-bar" role="img" aria-label={`${done} of ${item.total} done`}>
          <i style={{ width: `${item.total ? (done / item.total) * 100 : 0}%` }} />
        </div>
      )}
      <p className="nc-sent-numbers">
        {[
          item.status === "done" ? null : `${count(done)} of ${people(item.total)}`,
          item.channels.email ? `${count(item.emailed)} emailed` : null,
          item.channels.push ? `${count(item.notified)} notified` : null,
          item.skipped ? `${count(item.skipped)} couldn't be reached` : null,
          item.failures ? `${count(item.failures)} failed` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {item.status === "held" ? <p className="nc-held">Several emails failed in a row, so Mayfly stopped: {item.problem?.replace(/[.!]?$/, ".")} Nobody else was tried. Carry on once that&apos;s sorted out.</p> : null}
      {item.failed.length ? (
        <details>
          <summary>Who it failed for</summary>
          <ul>
            {item.failed.map((one, i) => (
              <li key={i}>
                {one.name}: {one.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {problem ? <p className="nc-held" role="alert">{problem}</p> : null}
      {item.status === "sending" ? <button type="button" className="md-btn" disabled={busy} onClick={() => void act("stop")}>Stop sending</button> : null}
      {(item.status === "held" || item.status === "stopped") && item.left ? (
        <button type="button" className="md-btn" disabled={busy} onClick={() => void act("resume")}>Carry on with the other {count(item.left)}</button>
      ) : null}
    </li>
  );
}

/** Admin → Announcements: write once, send to many by email, notification or both. */
export function AnnouncementsPage() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [buttonText, setButtonText] = useState("");
  const [buttonHref, setButtonHref] = useState("");
  const [audience, setAudience] = useState<AudienceId>("clients");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState("");
  const [email, setEmail] = useState(true);
  const [push, setPush] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [newOnly, setNewOnly] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "send">("");
  const [note, setNote] = useState<{ bad: boolean; text: string; field?: string } | null>(null);
  const confirm = useRef<HTMLDialogElement>(null);

  const load = useCallback(async () => {
    try {
      setView(await adminGet<View>("/api/admin/announcements"));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't load this page.");
    }
  }, []);
  const sending = view?.sent.some((item) => item.status === "sending") ?? false;
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!sending) return;
    const timer = window.setInterval(() => void load(), 2_000);
    return () => window.clearInterval(timer);
  }, [sending, load]);
  // Without a mail service, email can't be picked.
  const mailReady = view?.mail.ready ?? false;
  useEffect(() => {
    if (view && !mailReady) setEmail(false);
  }, [view, mailReady]);

  const reach = useMemo(() => {
    const all = (view?.people ?? []).filter((person) => (audience === "chosen" ? picked.has(person.id) : person.in.includes(audience)));
    const chosen = newOnly ? all.filter((person) => !person.announcedAt) : all;
    const byEmail = chosen.filter((person) => person.block === null || (person.block === "unconfirmed" && unconfirmed));
    const byPush = chosen.filter((person) => person.push);
    return {
      chosen: chosen.length,
      already: all.filter((person) => person.announcedAt).length,
      email: byEmail.length,
      push: byPush.length,
      unconfirmed: chosen.filter((person) => person.block === "unconfirmed").length,
      unsubscribed: chosen.filter((person) => person.block === "unsubscribed").length,
      people: new Set([...(email ? byEmail : []), ...(push ? byPush : [])].map((person) => person.id)).size,
    };
  }, [view, audience, picked, unconfirmed, newOnly, email, push]);

  const text = { title, body, ...(buttonText || buttonHref ? { button: { text: buttonText, href: buttonHref } } : {}) };
  const bad = (field: string) => (note?.bad && note.field === field ? true : undefined);

  async function attempt(kind: "test" | "send", action: () => Promise<void>, done: string) {
    setBusy(kind);
    setNote(null);
    try {
      await action();
      setNote({ bad: false, text: done });
    } catch (caught) {
      const problem = caught as Error & { field?: string };
      setNote({ bad: true, text: problem.message, field: problem.field });
    }
    setBusy("");
    void load();
  }

  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = (view?.people ?? []).filter((person) => words.every((word) => `${person.name} ${person.email ?? ""}`.toLowerCase().includes(word)));

  return (
    <AppShell active="announcements">
      <div className="md-dash md-ui nc">
        <h1 className="title-in-header">Announcements</h1>
        {error ? (
          <div className="md-card md-problem" role="alert">
            <p>{error}</p>
            <button type="button" className="md-btn" onClick={() => void load()}>Try again</button>
          </div>
        ) : null}
        {!view ? (
          error ? null : <p className="md-muted" role="status">Loading…</p>
        ) : (
          <>
            <div className="md-grid nc-main">
              <form
                className="md-card nc-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  setNote(null);
                  confirm.current?.showModal();
                }}
              >
                <h2>Write an announcement</h2>
                <label>
                  <span>Title</span>
                  <input value={title} maxLength={120} required aria-invalid={bad("title")} onChange={(event) => setTitle(event.target.value)} placeholder="Mayfly will be down for an hour on Sunday" />
                </label>
                <label>
                  <span>Message</span>
                  <textarea value={body} maxLength={5000} rows={7} required aria-invalid={bad("body")} onChange={(event) => setBody(event.target.value)} placeholder={"Hi {{name}},\n\nWhat's happening, and what they should do."} />
                  <small>
                    <code>{"{{name}}"}</code> becomes each person&apos;s first name. A notification shows the first two lines.
                  </small>
                </label>
                <div className="nc-pair">
                  <label>
                    <span>Button (optional)</span>
                    <input value={buttonText} maxLength={40} aria-invalid={bad("buttonText")} onChange={(event) => setButtonText(event.target.value)} placeholder="See what's new" />
                  </label>
                  <label>
                    <span>Button opens</span>
                    <input value={buttonHref} maxLength={500} aria-invalid={bad("buttonHref")} onChange={(event) => setButtonHref(event.target.value)} placeholder="/blog/our-news" />
                  </label>
                </div>

                <fieldset>
                  <legend>Who gets it</legend>
                  <div className="nc-chips">
                    {view.audiences.map((item) => (
                      <label key={item.id} title={item.help}>
                        <input type="radio" name="audience" checked={audience === item.id} onChange={() => setAudience(item.id)} />
                        <span>
                          {item.label} <b>{item.id === "chosen" ? picked.size : view.people.filter((person) => person.in.includes(item.id)).length}</b>
                        </span>
                      </label>
                    ))}
                  </div>
                  {audience === "chosen" ? (
                    <div className="nc-pick">
                      <input type="search" aria-label="Find a person" placeholder="Find by name or email" value={find} onChange={(event) => setFind(event.target.value)} />
                      <ul>
                        {found.slice(0, 100).map((person) => (
                          <li key={person.id}>
                            <label>
                              <input
                                type="checkbox"
                                checked={picked.has(person.id)}
                                onChange={(event) => {
                                  const next = new Set(picked);
                                  if (event.target.checked) next.add(person.id);
                                  else next.delete(person.id);
                                  setPicked(next);
                                }}
                              />
                              <span>
                                <b>{person.name}</b>
                                <small>{person.email ?? "No email"}{person.push ? " · notifications on" : ""}</small>
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                      {found.length > 100 ? <small>Showing the first 100. Search to find others.</small> : null}
                    </div>
                  ) : null}
                  {reach.already || newOnly ? (
                    <label className="nc-check">
                      <input type="checkbox" checked={newOnly} onChange={(event) => setNewOnly(event.target.checked)} />
                      <span>
                        <b>Skip {people(reach.already)} already emailed</b>
                        <small>They have had an announcement by email before. Good for a welcome message; leave it off for news everyone needs.</small>
                      </span>
                    </label>
                  ) : null}
                </fieldset>

                <fieldset>
                  <legend>How</legend>
                  <label className="nc-check">
                    <input type="checkbox" checked={email} disabled={!mailReady} onChange={(event) => setEmail(event.target.checked)} />
                    <span>
                      <b>Email</b>
                      <small>{mailReady ? `Reaches ${people(reach.email)}${reach.unsubscribed ? `. ${people(reach.unsubscribed)} unsubscribed` : ""}` : view.mail.problem}</small>
                    </span>
                  </label>
                  <label className="nc-check">
                    <input type="checkbox" checked={push} onChange={(event) => setPush(event.target.checked)} />
                    <span>
                      <b>Notification</b>
                      <small>Reaches {people(reach.push)}. Each person turns these on in their account.</small>
                    </span>
                  </label>
                  {email && reach.unconfirmed ? (
                    <label className="nc-check">
                      <input type="checkbox" checked={unconfirmed} onChange={(event) => setUnconfirmed(event.target.checked)} />
                      <span>
                        <b>Also email {people(reach.unconfirmed)} with an unconfirmed address</b>
                        <small>They signed up with a password and never opened a link from us. Some addresses may be mistyped or someone else&apos;s, and too many of those can get your mail marked as spam.</small>
                      </span>
                    </label>
                  ) : null}
                </fieldset>

                {note ? <p className="nc-note" data-bad={note.bad ? "1" : undefined} role={note.bad ? "alert" : "status"}>{note.text}</p> : null}
                <button type="submit" className="md-btn nc-send" data-tone="m" disabled={busy !== "" || reach.people === 0 || sending}>
                  {sending ? "Another one is being sent" : reach.people ? `Send to ${people(reach.people)}…` : "This reaches nobody"}
                </button>
              </form>

              <div className="md-grid nc-side">
                <section className="md-card">
                  <h2>Preview</h2>
                  <div className="nc-mail" data-off={email ? undefined : "1"}>
                    <h3>{named(title) || "Your title"}</h3>
                    {(named(body) || "Your message").split(/\n{2,}/).map((part, i) => <p key={i}>{part}</p>)}
                    {buttonText ? <span className="nc-mail-button">{buttonText}</span> : null}
                    <p>The Mayfly team</p>
                  </div>
                  {push ? (
                    <div className="nc-notice">
                      <AdminIcon name="bell" />
                      <div>
                        <b>{named(title) || "Your title"}</b>
                        <p>{named(body).replace(/\s+/g, " ").trim().slice(0, 160) || "Your message"}</p>
                      </div>
                    </div>
                  ) : null}
                  {mailReady ? (
                    <div className="nc-test">
                      <label>
                        <span>Send yourself a test email first</span>
                        <input type="email" value={testTo} aria-invalid={bad("to")} onChange={(event) => setTestTo(event.target.value)} placeholder="you@example.com" />
                      </label>
                      <button type="button" className="md-btn" disabled={busy !== ""} onClick={() => void attempt("test", () => post("/test", { ...text, to: testTo }), `Test sent to ${testTo}.`)}>
                        {busy === "test" ? "Sending…" : "Send test"}
                      </button>
                    </div>
                  ) : null}
                </section>
              </div>
            </div>

            <section className="md-card md-stack">
              <h2 className="nc-h">Sent before</h2>
              {view.sent.length ? (
                <ul className="nc-sent">
                  {view.sent.map((item) => <Progress key={item.id} item={item} onDone={() => void load()} />)}
                </ul>
              ) : (
                <p className="md-empty">Nothing yet.</p>
              )}
            </section>

            <dialog ref={confirm} className="md-dialog" aria-labelledby="nc-confirm">
              <h2 id="nc-confirm">Send to {people(reach.people)}?</h2>
              <p className="nc-confirm">
                “{title}” goes out now by {[email && "email", push && "notification"].filter(Boolean).join(" and ")}. What has been sent can&apos;t be taken back.
              </p>
              <div className="md-tools md-end">
                <button type="button" className="md-btn" onClick={() => confirm.current?.close()}>Not yet</button>
                <button
                  type="button"
                  className="md-btn"
                  data-tone="m"
                  onClick={() => {
                    confirm.current?.close();
                    void attempt(
                      "send",
                      async () => {
                        await post("", { ...text, audience, people: audience === "chosen" ? [...picked] : undefined, email, push, unconfirmed: email && unconfirmed, newOnly, expect: reach.people });
                        setTitle("");
                        setBody("");
                        setButtonText("");
                        setButtonHref("");
                      },
                      "On its way. Follow it under Sent before.",
                    );
                  }}
                >
                  Send now
                </button>
              </div>
            </dialog>
          </>
        )}
      </div>
    </AppShell>
  );
}

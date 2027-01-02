"use client";

import { useEffect, useState, type FormEvent } from "react";

export type AccountSession = {
  signedIn?: boolean;
  hasPassword?: boolean;
  viewAs?: boolean;
  pendingEmail?: string;
  /** Nobody has shown this email is theirs yet, and a code can settle it. */
  confirmEmail?: boolean;
  team?: { role: "owner" | "admin" | "member"; owner?: string };
  user?: { name: string; email?: string; githubLogin?: string };
};

async function send(method: string, url: string, body: unknown) {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !json?.ok) throw new Error(typeof json?.error === "string" ? json.error : "That didn't work. Try again.");
  return json;
}

/** Your name and email. A new email is confirmed by a link sent to it, when this server can send email. */
export function ProfileCard({ session, onChange }: { session: AccountSession; onChange: (next: AccountSession) => void }) {
  const [name, setName] = useState(session.user?.name ?? "");
  const [email, setEmail] = useState(session.user?.email ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("email");
    if (result === "changed") setNotice("Your email is changed. Use it next time you sign in.");
    else if (result === "expired") setProblem("That email link has expired or was already used. Ask for a new one below.");
    else if (result === "taken") setProblem("Another account started using that email, so yours wasn't changed.");
  }, []);

  const emailChanged = email.trim().toLowerCase() !== (session.user?.email ?? "").toLowerCase();
  const nameChanged = name.trim() !== (session.user?.name ?? "");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      let next = session;
      const done: string[] = [];
      if (nameChanged) {
        const body = await send("POST", "/api/auth/profile", { name });
        next = { ...next, user: body.user as AccountSession["user"] };
        done.push("Your name is saved.");
      }
      if (emailChanged) {
        const body = await send("POST", "/api/auth/email/change", { email, password });
        if (body.pending) {
          next = { ...next, pendingEmail: String(body.email) };
          done.push(`We sent a link to ${String(body.email)}. Your email changes when you open it (within an hour).`);
          setEmail(next.user?.email ?? "");
        } else {
          next = { ...next, user: body.user as AccountSession["user"] };
          done.push("Your email is changed. Use it next time you sign in.");
        }
        setPassword("");
      }
      onChange(next);
      setNotice(done.join(" ") || "Nothing to change.");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn't work. Try again.");
    }
    setBusy(false);
  }

  return (
    <section className="si-card" aria-labelledby="pf-title">
      <h2 id="pf-title">Name and email</h2>
      <p className="si-lede">Your name shows to your team and on invoices. Your email is how you sign in.</p>
      {notice ? (
        <p className="si-sent" role="status">
          {notice}
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      {session.pendingEmail && !notice ? (
        <p className="si-note">Waiting for you to open the link we sent to {session.pendingEmail}.</p>
      ) : null}
      {session.confirmEmail && !session.pendingEmail ? (
        <p className="si-note">
          Your email isn&apos;t confirmed yet. <a href="/signin/confirm?next=/account">Confirm it with a code</a> to chat with us and get our news.
        </p>
      ) : null}
      <form className="si-form" onSubmit={(event) => void save(event)}>
        <label htmlFor="pf-name">Name</label>
        <input id="pf-name" autoComplete="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        <label htmlFor="pf-email">Email</label>
        <input id="pf-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        {emailChanged && session.hasPassword ? (
          <>
            <label htmlFor="pf-password">Your password, to change your email</label>
            <input id="pf-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          </>
        ) : null}
        <button type="submit" className="np-primary" disabled={busy || (!nameChanged && !emailChanged)}>
          {busy ? "Saving…" : "Save changes"}
        </button>
      </form>
    </section>
  );
}

/** Delete your own account, after typing your password (or your email, for an account without one). */
export function DeleteAccountCard({ session }: { session: AccountSession }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const member = session.team?.role && session.team.role !== "owner";

  async function remove(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const body = await send("DELETE", "/api/auth/account", { ...(session.hasPassword ? { password: secret } : { confirm: secret }), reason });
      window.location.assign(typeof body.next === "string" ? body.next : "/");
      return;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Your account wasn't deleted. Try again.");
    }
    setBusy(false);
  }

  return (
    <section className="si-card ac-self-delete" aria-labelledby="del-title">
      <h2 id="del-title">Delete your account</h2>
      <p className="si-lede">
        {member
          ? `You leave ${session.team?.owner ?? "the"} team and can't sign in again. The team's previews and billing stay with its owner.`
          : "You can't sign in again, your repositories stop getting previews on your plan, and running previews are put to sleep. Payment records and GST invoices are kept, as the law requires."}
      </p>
      {!open ? (
        <button type="button" className="np-secondary ac-self-delete-open" onClick={() => setOpen(true)}>
          Delete my account
        </button>
      ) : (
        <form className="si-form" onSubmit={(event) => void remove(event)}>
          {problem ? (
            <p className="error" role="alert">
              {problem}
            </p>
          ) : null}
          <label htmlFor="del-secret">
            {session.hasPassword ? "Your password" : session.user?.email ? `Type ${session.user.email} to confirm` : "Type DELETE to confirm"}
          </label>
          <input
            id="del-secret"
            type={session.hasPassword ? "password" : session.user?.email ? "email" : "text"}
            autoComplete={session.hasPassword ? "current-password" : "off"}
            required
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
          <label htmlFor="del-reason">Why are you leaving? (optional)</label>
          <input id="del-reason" type="text" maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
          <p className="si-note">This can&apos;t be undone. We keep your name, part of your email, the date and what you write here for a year.</p>
          <button type="submit" className="np-primary ac-self-delete-go" disabled={busy || !secret}>
            {busy ? "Deleting…" : "Delete my account for good"}
          </button>
          <button type="button" className="si-link" onClick={() => setOpen(false)}>
            Keep my account
          </button>
        </form>
      )}
    </section>
  );
}

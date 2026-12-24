"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { createdSignInUrl } from "@/lib/signup-handoff";
import { noteSignInPage } from "@/lib/tab-session";

type InviteView = {
  ok: boolean;
  email: string;
  owner: { name: string };
  hasAccount: boolean;
  signedInAs?: { name: string; email?: string };
  canJoin?: boolean;
  error?: string;
};

/**
 * Join a team (/join?token=…): the page an invite link opens. Someone new picks a name and password (the email is the
 * invited one); someone already signed in joins with that account.
 */
export function JoinPage() {
  const [token, setToken] = useState("");
  const [view, setView] = useState<InviteView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    noteSignInPage();
    const given = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(given);
    if (!given) {
      setProblem("This invite link is incomplete. Ask for a new one.");
      return;
    }
    void fetch(`/api/team/join/${encodeURIComponent(given)}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as InviteView | null;
        if (!res.ok || !body?.ok) setProblem(body?.error ?? "This invite link has expired or was already used. Ask for a new one.");
        else setView(body);
      })
      .catch(() => setProblem("Couldn't reach Mayfly. Check your connection and try again."));
  }, []);

  async function join(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/team/join/${encodeURIComponent(token)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(view?.signedInAs ? {} : { name: name.trim(), password }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; next?: string; created?: boolean; mailed?: boolean } | null;
      if (res.ok && body?.ok) {
        window.location.assign(body.created ? createdSignInUrl(body.next ?? "/board", { email: view?.email, name: name.trim(), team: view?.owner.name, mailed: body.mailed }) : (body.next ?? "/board"));
        return;
      }
      setProblem(body?.error ?? "That didn't work. Try again.");
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    }
    setBusy(false);
  }

  const here = `/join?token=${encodeURIComponent(token)}`;

  return (
    <AppShell active="join">
      <div className="si-page">
        <section className="si-card" aria-labelledby="jn-title">
          <h1 id="jn-title">{view ? `Join ${view.owner.name}'s team` : "Join a team on Mayfly"}</h1>
          {view ? (
            <p className="si-lede">You&apos;ll see the team&apos;s pull request previews. {view.owner.name} handles the plan and payments.</p>
          ) : null}

          {problem ? (
            <p className="si-problem" role="alert">
              {problem}
            </p>
          ) : null}

          {view?.signedInAs ? (
            view.canJoin ? (
              <form className="si-form" onSubmit={(event) => void join(event)}>
                <p className="si-lede">
                  You&apos;re signed in as <b>{view.signedInAs.name}</b>
                  {view.signedInAs.email ? ` (${view.signedInAs.email})` : ""}.
                </p>
                <button type="submit" className="np-primary" disabled={busy}>
                  {busy ? "Joining…" : `Join ${view.owner.name}'s team`}
                </button>
              </form>
            ) : (
              <p className="si-note">
                You&apos;re signed in as {view.signedInAs.name}, whose account already has its own repositories, team or credit, so it
                can&apos;t join another team. Sign out, then open this link again to join with a new account.
              </p>
            )
          ) : view && view.hasAccount ? (
            <p className="si-note">
              {view.email} already has a Mayfly account. <a href={`/signin?next=${encodeURIComponent(here)}`}>Sign in</a>, then you can
              join from this page.
            </p>
          ) : view ? (
            <form className="si-form" onSubmit={(event) => void join(event)}>
              <label htmlFor="jn-email">Email</label>
              <input id="jn-email" type="email" value={view.email} readOnly />
              <label htmlFor="jn-name">Your name</label>
              <input
                id="jn-name"
                type="text"
                autoComplete="name"
                maxLength={80}
                placeholder="Your full name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <label htmlFor="jn-password">Choose a password</label>
              <span className="si-password">
                <input
                  id="jn-password"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button type="button" className="si-show" onClick={() => setShow((on) => !on)} aria-pressed={show}>
                  {show ? "Hide" : "Show"}
                </button>
              </span>
              <button type="submit" className="np-primary" disabled={busy}>
                {busy ? "Joining…" : "Join the team"}
              </button>
            </form>
          ) : null}

          {!view && !problem ? <p className="si-lede">Loading…</p> : null}
        </section>
      </div>
    </AppShell>
  );
}

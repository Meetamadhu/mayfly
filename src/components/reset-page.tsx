"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { noteSignInPage } from "@/lib/tab-session";

type LinkView = { ok: boolean; name: string; email: string | null; expiresAt: string; error?: string };

/** Set a new password (/reset?token=…): the page a reset link from the Mayfly admin opens. */
export function ResetPage() {
  const [token, setToken] = useState("");
  const [view, setView] = useState<LinkView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    noteSignInPage();
    const given = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(given);
    if (!given) {
      setProblem("This reset link is incomplete. Ask for a new one with Forgot your password on the Sign in page, or through Contact us.");
      return;
    }
    void fetch(`/api/auth/reset/${encodeURIComponent(given)}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as LinkView | null;
        if (!res.ok || !body?.ok) setProblem(body?.error ?? "This reset link has expired or was already used. Ask for a new one with Forgot your password on the Sign in page, or through Contact us.");
        else setView(body);
      })
      .catch(() => setProblem("Couldn't reach Mayfly. Check your connection and try again."));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (password !== again) {
      setProblem("The two passwords don't match.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/auth/reset/${encodeURIComponent(token)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; next?: string } | null;
      if (res.ok && body?.ok) {
        window.location.assign(body.next ?? "/signin?changed=1");
        return;
      }
      setProblem(body?.error ?? "The password wasn't changed. Try again.");
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <AppShell active="password">
      <div className="si-page">
        <section className="si-card" aria-labelledby="rs-title">
          <h1 id="rs-title">Set a new password</h1>
          {view ? (
            <p className="si-lede">
              For {view.name}
              {view.email ? ` (${view.email})` : ""}. You&apos;ll be signed in straight after.
            </p>
          ) : null}
          {problem ? (
            <p className="si-problem" role="alert">
              {problem}
            </p>
          ) : null}
          {view ? (
            <form className="si-form" onSubmit={(event) => void save(event)}>
              <label htmlFor="rs-password">New password</label>
              <span className="si-password">
                <input
                  id="rs-password"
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
              <label htmlFor="rs-again">Type it again</label>
              <input
                id="rs-again"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={8}
                value={again}
                onChange={(event) => setAgain(event.target.value)}
              />
              <button type="submit" className="np-primary" disabled={busy}>
                {busy ? "Saving…" : "Save and sign in"}
              </button>
            </form>
          ) : null}
          {!view && !problem ? <p className="si-lede">Loading…</p> : null}
          {problem && !view ? (
            <p className="si-note">
              <a href="/signin">Back to sign in</a>
            </p>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}

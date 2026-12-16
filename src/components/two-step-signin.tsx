"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { noteSignInPage } from "@/lib/tab-session";

/**
 * Sign-in code (/signin/code): the second step for an account with two-step sign-in on. The password, email link or
 * GitHub already checked out; this asks for the 6-digit code from the authenticator app, or a recovery code.
 */
export function TwoStepSignIn() {
  const [next, setNext] = useState("/board");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [restart, setRestart] = useState<string | null>(null);
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get("next");
    if (given && given.startsWith("/") && !given.startsWith("//") && !/^\/(signin|admin\/login)(?:[/?#]|$)/.test(given)) setNext(given);
    noteSignInPage();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/auth/two-step/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim(), next }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string; next?: string; recoveryLeft?: number };
      if (res.ok && body.ok) {
        if (typeof body.recoveryLeft === "number") {
          // Say how many recovery codes are left before moving on.
          setLeft(body.recoveryLeft);
          setRestart(body.next ?? next);
          setBusy(false);
          return;
        }
        window.location.assign(body.next ?? next);
        return;
      }
      setProblem(body.error ?? "That code didn't work. Try again.");
      if (body.code === "expired") {
        // The half-way sign-in ran out (10 minutes): back to the start.
        setCode("");
        const again = body.next ?? "/signin";
        window.setTimeout(() => window.location.assign(again), 2500);
      }
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <AppShell active="signin" bare>
      <div className="si-page">
        <section className="si-card" aria-labelledby="tc-title">
          <h1 id="tc-title">Enter your sign-in code</h1>
          {left !== null && restart ? (
            <>
              <p className="si-sent" role="status">
                You&apos;re signed in with a recovery code. It can&apos;t be used again, and you have {left} left.
                {left <= 3 ? " Make new ones from your account menu → Password and two-step." : ""}
              </p>
              <a className="np-primary si-continue" href={restart}>
                Continue
              </a>
            </>
          ) : (
            <>
              <p className="si-lede">
                {recovery
                  ? "Type one of the recovery codes you saved when you turned on two-step sign-in. Each works once."
                  : "Open your authenticator app and type the 6-digit code it shows for Mayfly."}
              </p>
              {problem ? (
                <p className="si-problem" role="alert">
                  {problem}
                </p>
              ) : null}
              <form className="si-form" onSubmit={(event) => void submit(event)}>
                <label htmlFor="tc-code">{recovery ? "Recovery code" : "6-digit code"}</label>
                <input
                  id="tc-code"
                  className="tc-code"
                  inputMode={recovery ? "text" : "numeric"}
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  autoFocus
                  maxLength={recovery ? 14 : 7}
                  placeholder={recovery ? "xxxxx-xxxxx" : "123456"}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
                <button type="submit" className="np-primary" disabled={busy}>
                  {busy ? "Checking…" : "Sign in"}
                </button>
              </form>
              <button
                type="button"
                className="si-link"
                onClick={() => {
                  setRecovery((on) => !on);
                  setCode("");
                  setProblem(null);
                }}
              >
                {recovery ? "Use a code from the app instead" : "Lost your phone? Use a recovery code"}
              </button>
              <p className="si-note">
                No phone and no recovery codes? <a href="/contact">Contact us</a>: once we&apos;ve checked it&apos;s you, we can turn
                two-step sign-in off for your account.
              </p>
              <p className="si-switch">
                <a href={`/signin?next=${encodeURIComponent(next)}`}>Start again</a>
              </p>
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}

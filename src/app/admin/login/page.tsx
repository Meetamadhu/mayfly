"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { noteSignInPage } from "@/lib/tab-session";

/** Where to go after signing in: `next` when it is a page on this site, otherwise the Previews dashboard. */
function afterSignIn(next: string | null) {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.length > 300) return "/board";
  if (/[\u0000-\u001f]/.test(next) || /^\/(signin|admin\/login)(?:[/?#]|$)/.test(next) || next.startsWith("/api/")) return "/board";
  return next;
}

export default function AdminLoginPage() {
  const [token, setToken] = useState("");
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set once the token was right and two-step sign-in wants a code. */
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState("");
  const [idle, setIdle] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setIdle(params.get("idle") === "1");
    setClosed(params.get("closed") === "1");
    noteSignInPage();
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch("/api/admin/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(needCode ? { token, code } : { token }),
      });
      if (response.ok) {
        // Back to the page they came from (only a page on this site), otherwise the Previews dashboard.
        window.location.assign(afterSignIn(new URLSearchParams(window.location.search).get("next")));
        return;
      }
      const body = await response.json().catch(() => null);
      if (body?.code === "two_step_required") {
        setNeedCode(true);
        return;
      }
      if (body?.code === "token_locked") {
        setProblem(body.error);
        return;
      }
      if (body?.code === "two_step_wrong" || body?.code === "two_step_locked") {
        setCode("");
        setProblem(body.error);
        return;
      }
      setProblem(
        response.status === 401
          ? "That token didn't work. Check you're on the right Mayfly (the demo and the test server have different tokens) and that the whole token was copied."
          : "Mayfly couldn't check the token just now. Try again in a moment.",
      );
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell active="admin" bare>
      <div className="admin-panel admin-in-shell">
      <section className="panel login-card" aria-label="Admin sign in">
        <h1>Admin sign-in</h1>
        <p className="help login-lede">This part is for the people who look after Mayfly. Ask the project owner for the admin token.</p>
        {closed && !idle ? (
          <p className="si-idle" role="status">
            You were signed out because Mayfly was closed. Sign in again to continue.
          </p>
        ) : null}
        {idle ? (
          <p className="si-idle" role="status">
            You were signed out after 30 minutes without activity. Sign in again to continue.
          </p>
        ) : null}
        <form onSubmit={(event) => void onSubmit(event)}>
          <label htmlFor="admin-token">Admin token</label>
          <div className="token-field">
            <input
              id="admin-token"
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              required
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <button
              type="button"
              className="secondary"
              aria-pressed={show}
              aria-label={show ? "Hide token" : "Show token"}
              onClick={() => setShow((visible) => !visible)}
            >
              {show ? "Hide" : "Show"}
            </button>
          </div>
          {needCode ? (
            <div className="ts-login">
              <label htmlFor="admin-code">Code from your authenticator app</label>
              <input
                id="admin-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
                maxLength={7}
                required
                autoFocus
                placeholder="123456"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <p className="help">Two-step sign-in is on. Open the app and type the 6-digit code shown for Mayfly.</p>
            </div>
          ) : null}
          <button type="submit" className="login-submit" disabled={busy}>
            {busy ? "Signing in…" : needCode ? "Check code" : "Sign in"}
          </button>
        </form>
        {problem ? <p className="error" role="alert">{problem}</p> : null}
      </section>
      <p className="login-back">
        <a href="/board">Back to Previews</a>
      </p>
      </div>
    </AppShell>
  );
}

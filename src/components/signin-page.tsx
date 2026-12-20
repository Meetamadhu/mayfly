"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { createdSignInUrl, takeCreatedEmail } from "@/lib/signup-handoff";
import { noteSignInPage } from "@/lib/tab-session";

type Methods = { ready: boolean; github: boolean; email: boolean; password: boolean };

function GithubMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
  );
}

/**
 * Sign in (/signin): with GitHub, with an email and password, or with a one-time link sent by email. "Create account"
 * makes an account with a name, email and password (or with GitHub). Admins still use the admin token at
 * /admin/login; this page is for everyone else.
 */
export function SignInPage() {
  const [methods, setMethods] = useState<Methods | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [next, setNext] = useState("/board");
  // "Sign up" links add ?new=1: the same page, worded for someone new.
  const [isNew, setIsNew] = useState(false);
  const [idle, setIdle] = useState(false);
  const [closed, setClosed] = useState(false);
  // ?created=1: just made an account (sign-up doesn't sign in), so show the sign-in form with a welcome.
  const [created, setCreated] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const given = params.get("next");
    if (given && given.startsWith("/") && !given.startsWith("//") && !/^\/(signin|admin\/login)(?:[/?#]|$)/.test(given)) setNext(given);
    const justCreated = params.get("created") === "1";
    setCreated(justCreated);
    if (justCreated) setEmail(takeCreatedEmail());
    setIsNew(!justCreated && params.get("new") === "1");
    setIdle(params.get("idle") === "1");
    setClosed(params.get("closed") === "1");
    noteSignInPage();
    const error = params.get("error");
    if (error) setProblem(error.slice(0, 200));
    void fetch("/api/auth/methods", { cache: "no-store" })
      .then((res) => res.json() as Promise<Methods>)
      .then((body) =>
        setMethods({ ready: Boolean(body.ready), github: Boolean(body.github), email: Boolean(body.email), password: Boolean(body.password) }),
      )
      .catch(() => setMethods({ ready: false, github: false, email: false, password: false }));
  }, []);

  /** Create account (name, email, password), then sign in on /signin?created=1; or sign in (email, password). */
  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(isNew ? "/api/auth/signup" : "/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, next, ...(isNew && name.trim() ? { name: name.trim() } : {}) }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; next?: string; created?: boolean };
      if (res.ok && body.ok) {
        window.location.assign(body.created ? createdSignInUrl(body.next ?? next, email.trim()) : (body.next ?? next));
        return;
      }
      setProblem(body.error ?? (isNew ? "That account wasn't created. Try again." : "That didn't sign you in. Try again."));
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    }
    setBusy(false);
  }

  async function sendLink(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/auth/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, next }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; devLink?: string };
      if (res.ok && body.ok) {
        setSentTo(email.trim());
        setDevLink(body.devLink ?? null);
      } else {
        setProblem(body.error ?? "The link couldn't be sent. Try again in a moment.");
      }
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  /** Switch between "Sign in" and "Create account" without leaving the page (the address keeps ?new=1 for sharing). */
  function chooseMode(create: boolean) {
    setIsNew(create);
    setProblem(null);
    const url = new URL(window.location.href);
    if (create) url.searchParams.set("new", "1");
    else url.searchParams.delete("new");
    window.history.replaceState(null, "", url.toString());
  }

  const nothingSetUp = methods !== null && (!methods.ready || (!methods.github && !methods.email && !methods.password));
  const passwordOff = methods !== null && !methods.password;

  return (
    <AppShell active="signin">
      <div className="si-page">
        <section className="si-card" aria-labelledby="si-title">
          <div className="si-tabs" role="tablist" aria-label="Sign in or create an account">
            <button type="button" role="tab" aria-selected={!isNew} className="si-tab" onClick={() => chooseMode(false)}>
              Sign in
            </button>
            <button type="button" role="tab" aria-selected={isNew} className="si-tab" onClick={() => chooseMode(true)}>
              Create account
            </button>
          </div>
          <h1 id="si-title">{isNew ? "Create your Mayfly account" : "Sign in to Mayfly"}</h1>
          <p className="si-lede">
            {isNew
              ? methods?.github
                ? "Use GitHub, or your name, email and a password."
                : "Free on the Sandbox plan. No card needed."
              : methods?.github
                ? "See your previews, your costs and your credit. Sign in with GitHub, or your email and password."
                : "See your previews, your costs and your credit."}
          </p>

          {created && !isNew && !problem ? (
            <p className="si-idle" role="status">
              Welcome to Mayfly! Your account has been created. Sign in to continue.
            </p>
          ) : null}
          {closed && !idle && !problem ? (
            <p className="si-idle" role="status">
              You were signed out because Mayfly was closed. Sign in again to continue.
            </p>
          ) : null}
          {idle && !problem ? (
            <p className="si-idle" role="status">
              You were signed out after 30 minutes without activity. Sign in again to continue.
            </p>
          ) : null}
          {problem ? (
            <p className="si-problem" role="alert">
              {problem}
            </p>
          ) : null}

          {sentTo ? (
            <div className="si-sent" role="status">
              <strong>Check your email</strong>
              <p>
                We sent a sign-in link to 
                <b>{sentTo}</b>. It works once, for 15 minutes.
              </p>
              {devLink ? (
                <p className="si-dev">
                  Email isn&apos;t set up on this server, so here is the link: <a href={devLink}>Sign in</a>
                </p>
              ) : null}
              <button type="button" className="np-secondary" onClick={() => setSentTo(null)}>
                Use another email
              </button>
            </div>
          ) : (
            <>
              {/* GitHub only shows once it is set up on this server (a greyed-out button looks broken). */}
              {methods?.github ? (
                <>
                  <a
                    className="si-github"
                    href={`/api/auth/github?next=${encodeURIComponent(next)}${isNew ? "&signup=1" : ""}`}
                  >
                    <GithubMark />
                    {isNew ? "Sign up with GitHub" : "Continue with GitHub"}
                  </a>

                  <p className="si-or">
                    <span>or</span>
                  </p>
                </>
              ) : null}

              <form className="si-form" onSubmit={(event) => void submitPassword(event)}>
                {isNew ? (
                  <>
                    <label htmlFor="si-name">Your name</label>
                    <input
                      id="si-name"
                      type="text"
                      autoComplete="name"
                      maxLength={80}
                      placeholder="Asha Rao"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      disabled={passwordOff}
                    />
                  </>
                ) : null}
                <label htmlFor="si-email">Email</label>
                <input
                  id="si-email"
                  type="email"
                  autoComplete={isNew ? "email" : "username"}
                  required
                  placeholder="you@company.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={passwordOff}
                />
                <label htmlFor="si-password">Password</label>
                <span className="si-password">
                  <input
                    id="si-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={isNew ? "new-password" : "current-password"}
                    required
                    minLength={isNew ? 8 : undefined}
                    placeholder={isNew ? "At least 8 characters" : "Your password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={passwordOff}
                  />
                  <button type="button" className="si-show" onClick={() => setShowPassword((on) => !on)} aria-pressed={showPassword}>
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </span>
                <button type="submit" className="np-primary" disabled={busy || passwordOff}>
                  {busy ? (isNew ? "Creating…" : "Signing in…") : isNew ? "Create account" : "Sign in"}
                </button>
                {passwordOff ? <p className="si-note">Sign-in isn&apos;t set up on this server yet.</p> : null}
                {!isNew && !passwordOff ? (
                  <p className="si-note">
                    Forgot your password? <a href="/contact">Ask us</a> for a reset link.
                  </p>
                ) : null}
                {!isNew && methods?.email ? (
                  <button
                    type="button"
                    className="si-link si-maillink"
                    disabled={busy || !email.trim()}
                    onClick={(event) => void sendLink(event)}
                  >
                    No password? Email me a sign-in link instead
                  </button>
                ) : null}
              </form>
            </>
          )}

          {nothingSetUp ? (
            <p className="si-note">
              The server owner needs to add GitHub sign-in (GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET) or email (SMTP_URL and
              REPORT_EMAIL_FROM).
            </p>
          ) : null}

          <p className="si-switch">
            {isNew ? "Already have an account? " : "New to Mayfly? "}
            <button type="button" className="si-link" onClick={() => chooseMode(!isNew)}>
              {isNew ? "Sign in" : "Create an account"}
            </button>
          </p>

          <p className="si-admin">
            Look after this Mayfly server? <a href={`/admin/login?next=${encodeURIComponent(next)}`}>Admin sign-in</a>
          </p>
        </section>
      </div>
    </AppShell>
  );
}

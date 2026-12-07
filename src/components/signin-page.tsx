"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";

type Methods = { ready: boolean; github: boolean; email: boolean };

function GithubMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
  );
}

/**
 * Sign in (/signin): with GitHub, or with a one-time link sent by email. Admins still use the admin token at
 * /admin/login; this page is for everyone else.
 */
export function SignInPage() {
  const [methods, setMethods] = useState<Methods | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [next, setNext] = useState("/board");
  // "Sign up" links add ?new=1: the same page, worded for someone new.
  const [isNew, setIsNew] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const given = params.get("next");
    if (given && given.startsWith("/") && !given.startsWith("//") && !/^\/(signin|admin\/login)(?:[/?#]|$)/.test(given)) setNext(given);
    setIsNew(params.get("new") === "1");
    const error = params.get("error");
    if (error) setProblem(error.slice(0, 200));
    void fetch("/api/auth/methods", { cache: "no-store" })
      .then((res) => res.json() as Promise<Methods>)
      .then((body) => setMethods({ ready: Boolean(body.ready), github: Boolean(body.github), email: Boolean(body.email) }))
      .catch(() => setMethods({ ready: false, github: false, email: false }));
  }, []);

  async function sendLink(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/auth/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, next, ...(isNew ? { create: true } : {}), ...(isNew && name.trim() ? { name: name.trim() } : {}) }),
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

  const nothingSetUp = methods !== null && (!methods.ready || (!methods.github && !methods.email));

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
              ? "Use GitHub, or your name and email. There's no password: we email you a link, and your account is ready when you open it."
              : "See your previews, your costs and your credit with GitHub or a link sent to your email."}
          </p>

          {problem ? (
            <p className="si-problem" role="alert">
              {problem}
            </p>
          ) : null}

          {sentTo ? (
            <div className="si-sent" role="status">
              <strong>Check your email</strong>
              <p>
                {isNew ? "To finish creating your account, open the link we sent to " : "We sent a sign-in link to "}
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
              <a
                className="si-github"
                href={`/api/auth/github?next=${encodeURIComponent(next)}${isNew ? "&signup=1" : ""}`}
                aria-disabled={methods !== null && !methods.github ? true : undefined}
                onClick={(event) => {
                  if (methods !== null && !methods.github) event.preventDefault();
                }}
              >
                <GithubMark />
                {isNew ? "Sign up with GitHub" : "Continue with GitHub"}
              </a>
              {methods !== null && !methods.github ? <p className="si-note">GitHub sign-in isn&apos;t set up on this server yet.</p> : null}

              <p className="si-or">
                <span>or</span>
              </p>

              <form className="si-form" onSubmit={(event) => void sendLink(event)}>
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
                      disabled={methods !== null && !methods.email}
                    />
                  </>
                ) : null}
                <label htmlFor="si-email">Email</label>
                <input
                  id="si-email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@company.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={methods !== null && !methods.email}
                />
                <button type="submit" className="np-primary" disabled={busy || (methods !== null && !methods.email)}>
                  {busy ? "Sending…" : isNew ? "Create account" : "Email me a sign-in link"}
                </button>
                {methods !== null && !methods.email ? <p className="si-note">Email sign-in isn&apos;t set up on this server yet.</p> : null}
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

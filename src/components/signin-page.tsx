"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AdminSignInForm } from "@/components/admin-signin-form";
import { AppShell } from "@/components/app-shell";
import { SignInIcon } from "@/components/signin-icons";
import { createdSignInUrl, takeCreatedEmail } from "@/lib/signup-handoff";
import { noteSignInPage } from "@/lib/tab-session";

type Methods = { ready: boolean; github: boolean; email: boolean; password: boolean };
type Tab = "signin" | "signup" | "admin";

const TABS: { id: Tab; label: string }[] = [
  { id: "signin", label: "Sign in" },
  { id: "signup", label: "Sign up" },
  { id: "admin", label: "Admin" },
];

const INTRO: Record<Tab, { title: string; text: string }> = {
  signin: { title: "Sign in to Mayfly", text: "Open your previews, usage and billing." },
  signup: { title: "Create your account", text: "Free for one project. No card needed." },
  admin: { title: "Admin sign-in", text: "For the Mayfly team, with the admin token." },
};

function GithubMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
  );
}

/** The tab an address opens: ?tab=signup (or the older ?new=1), ?tab=admin, otherwise Sign in. */
function tabFrom(params: URLSearchParams): Tab {
  if (params.get("created") === "1") return "signin";
  const tab = params.get("tab");
  if (tab === "admin") return "admin";
  if (tab === "signup" || params.get("new") === "1") return "signup";
  return "signin";
}

/**
 * Sign in (/signin), one page with three tabs, each with only its own form. Sign in: email and password, plus GitHub
 * and a one-time email link when set up. Sign up (?tab=signup): name, email and password, or GitHub. Admin
 * (?tab=admin): the admin token, the same form as /admin/login.
 */
export function SignInPage() {
  const [methods, setMethods] = useState<Methods | null>(null);
  const [tab, setTab] = useState<Tab>("signin");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  /** What was emailed to sentTo: a sign-in link or a password reset link. */
  const [sentKind, setSentKind] = useState<"link" | "reset">("link");
  const [devLink, setDevLink] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A wrong password (or too many tries) on Sign in: the error offers a way to reset it.
  const [offerReset, setOfferReset] = useState(false);
  const [next, setNext] = useState("/board");
  const [idle, setIdle] = useState(false);
  const [closed, setClosed] = useState(false);
  // ?changed=1: the password was just changed (or reset), which signs out everywhere.
  const [changed, setChanged] = useState(false);
  // ?created=1: just made an account (sign-up doesn't sign in), so show the sign-in form with a welcome.
  const [created, setCreated] = useState(false);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ signin: null, signup: null, admin: null });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const given = params.get("next");
    if (given && given.startsWith("/") && !given.startsWith("//") && !/^\/(signin|admin\/login)(?:[/?#]|$)/.test(given)) setNext(given);
    const justCreated = params.get("created") === "1";
    setCreated(justCreated);
    if (justCreated) setEmail(takeCreatedEmail());
    setTab(tabFrom(params));
    setIdle(params.get("idle") === "1");
    setClosed(params.get("closed") === "1");
    setChanged(params.get("changed") === "1");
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

  const isNew = tab === "signup";

  /** Create account (name, email, password), then sign in on /signin?created=1; or sign in (email, password). */
  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password || busy) return;
    setBusy(true);
    setProblem(null);
    setOfferReset(false);
    try {
      const res = await fetch(isNew ? "/api/auth/signup" : "/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, next, ...(isNew && name.trim() ? { name: name.trim() } : {}) }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string; next?: string; created?: boolean };
      if (res.ok && body.ok) {
        window.location.assign(body.created ? createdSignInUrl(body.next ?? next, email.trim()) : (body.next ?? next));
        return;
      }
      setProblem(body.error ?? (isNew ? "That account wasn't created. Try again." : "That didn't sign you in. Try again."));
      setOfferReset(!isNew && (body.code === "wrong" || body.code === "rate_limited"));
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
        setSentKind("link");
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

  /** "Forgot your password?": emails a link to set a new one, to the address typed above. */
  async function sendReset() {
    if (busy) return;
    if (!email.trim()) {
      setProblem("Type your email above first, then choose Forgot your password.");
      return;
    }
    setBusy(true);
    setProblem(null);
    setOfferReset(false);
    try {
      const res = await fetch("/api/auth/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; devLink?: string };
      if (res.ok && body.ok) {
        setSentKind("reset");
        setSentTo(email.trim());
        setDevLink(body.devLink ?? null);
      } else {
        setProblem(body.error ?? "The email couldn't be sent. Try again in a moment.");
      }
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  /** Open a tab without leaving the page: the address says which (?tab=) and keeps ?next=. */
  function choose(to: Tab, focus = false) {
    setTab(to);
    setProblem(null);
    setOfferReset(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("new");
    if (to === "signin") url.searchParams.delete("tab");
    else url.searchParams.set("tab", to);
    window.history.replaceState(null, "", url.toString());
    if (focus) tabRefs.current[to]?.focus();
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const at = TABS.findIndex((item) => item.id === tab);
    let to = -1;
    if (event.key === "ArrowRight") to = (at + 1) % TABS.length;
    else if (event.key === "ArrowLeft") to = (at - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = TABS.length - 1;
    if (to < 0) return;
    event.preventDefault();
    choose(TABS[to].id, true);
  }

  const nothingSetUp = methods !== null && (!methods.ready || (!methods.github && !methods.email && !methods.password));
  const passwordOff = methods !== null && !methods.password;

  return (
    <AppShell active="signin">
      <div className="si-page">
        <section className="si-card si-door" aria-labelledby="si-title">
          <header className="si-head">
            <div>
              <h1 id="si-title">{INTRO[tab].title}</h1>
              <p>{INTRO[tab].text}</p>
            </div>
            <span className="si-badge">
              <SignInIcon name={tab} size={24} />
            </span>
          </header>

          <div className="si-tabs" role="tablist" aria-label="Sign in, sign up or admin sign-in">
            {TABS.map((item) => (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[item.id] = el;
                }}
                type="button"
                role="tab"
                id={`si-tab-${item.id}`}
                aria-selected={tab === item.id}
                aria-controls="si-panel"
                tabIndex={tab === item.id ? 0 : -1}
                className="si-tab"
                onClick={() => choose(item.id)}
                onKeyDown={onTabKey}
              >
                <SignInIcon name={item.id} size={17} />
                {item.label}
              </button>
            ))}
          </div>

          <div role="tabpanel" id="si-panel" aria-labelledby={`si-tab-${tab}`}>
            {tab === "admin" ? (
              <AdminSignInForm variant="card" />
            ) : (
              <>
                {tab === "signin" && created && !problem ? (
                  <p className="si-idle" role="status">
                    Welcome to Mayfly! Your account has been created. Sign in to continue.
                  </p>
                ) : null}
                {tab === "signin" && changed && !problem ? (
                  <p className="si-idle" role="status">
                    Your password has been changed and you have been signed out. Sign in again with your new password.
                  </p>
                ) : null}
                {tab === "signin" && closed && !idle && !changed && !problem ? (
                  <p className="si-idle" role="status">
                    You were signed out because Mayfly was closed. Sign in again to continue.
                  </p>
                ) : null}
                {tab === "signin" && idle && !problem ? (
                  <p className="si-idle" role="status">
                    You were signed out after 30 minutes without activity. Sign in again to continue.
                  </p>
                ) : null}
                {problem ? (
                  <p className="si-problem" role="alert">
                    {problem}
                    {offerReset && tab === "signin" ? (
                      <span className="si-problem-reset">
                        Forgot your password?{" "}
                        {methods?.email ? (
                          <button type="button" className="si-link" disabled={busy} onClick={() => void sendReset()}>
                            Reset it
                          </button>
                        ) : (
                          <a href="/contact">Ask us to reset it</a>
                        )}
                      </span>
                    ) : null}
                  </p>
                ) : null}

                {sentTo && !isNew ? (
                  <div className="si-sent" role="status">
                    <strong>Check your email</strong>
                    {sentKind === "reset" ? (
                      <p>
                        If <b>{sentTo}</b> has a Mayfly account, we sent it a link to choose a new password. It works once, for 1 hour.
                      </p>
                    ) : (
                      <p>
                        We sent a sign-in link to 
                        <b>{sentTo}</b>. It works once, for 15 minutes.
                      </p>
                    )}
                    {devLink ? (
                      <p className="si-dev">
                        Email isn&apos;t set up on this server, so here is the link:{" "}
                        <a href={devLink}>{sentKind === "reset" ? "Set a new password" : "Sign in"}</a>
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
                          <span>or use your email</span>
                        </p>
                      </>
                    ) : null}

                    <form className="si-form" onSubmit={(event) => void submitPassword(event)}>
                      {isNew ? (
                        <>
                          <label htmlFor="si-name">Your name</label>
                          <span className="si-field">
                            <SignInIcon name="name" />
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
                          </span>
                        </>
                      ) : null}
                      <label htmlFor="si-email">Email</label>
                      <span className="si-field">
                        <SignInIcon name="email" />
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
                      </span>
                      <label htmlFor="si-password">Password</label>
                      <span className="si-field si-password">
                        <SignInIcon name="password" />
                        <input
                          id="si-password"
                          type={showPassword ? "text" : "password"}
                          autoComplete={isNew ? "new-password" : "current-password"}
                          required
                          minLength={isNew ? 8 : undefined}
                          aria-describedby={isNew ? "si-password-hint" : undefined}
                          placeholder={isNew ? "Choose a password" : "Your password"}
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          disabled={passwordOff}
                        />
                        <button
                          type="button"
                          className="si-show"
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          onClick={() => setShowPassword((on) => !on)}
                        >
                          <SignInIcon name={showPassword ? "hide" : "show"} />
                        </button>
                      </span>
                      {isNew ? (
                        <p className="si-hint" id="si-password-hint">
                          At least 8 characters.
                        </p>
                      ) : null}
                      <button type="submit" className="np-primary" disabled={busy || passwordOff}>
                        {busy ? (isNew ? "Creating…" : "Signing in…") : isNew ? "Create account" : "Sign in"}
                      </button>
                      {passwordOff ? <p className="si-note">Sign-in isn&apos;t set up on this server yet.</p> : null}
                      {/* Only with email set up; the Sign in and Sign up tabs above switch between the two forms. */}
                      {!isNew && !passwordOff && methods?.email ? (
                        <p className="si-note">
                          <button type="button" className="si-link" disabled={busy} onClick={() => void sendReset()}>
                            Forgot your password?
                          </button>{" "}
                          We&apos;ll email you a link to choose a new one.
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

              </>
            )}
          </div>
        </section>
      </div>
    </AppShell>
  );
}

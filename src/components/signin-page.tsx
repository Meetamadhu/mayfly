"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AccountCreated } from "@/components/account-created";
import { AdminSignInForm } from "@/components/admin-signin-form";
import { AppShell } from "@/components/app-shell";
import { SignInIcon } from "@/components/signin-icons";
import { createdSignInUrl, takeCreated, type Created } from "@/lib/signup-handoff";
import { noteSignInPage } from "@/lib/tab-session";

type Methods = { ready: boolean; github: boolean; google: boolean; email: boolean; password: boolean };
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

/** Google's own mark: their rules for this button ask for it unchanged, in its colours. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 256 262" width="19" height="19" aria-hidden="true">
      <path fill="#4285f4" d="M255.878 133.451c0-10.734-.871-18.567-2.756-26.69H130.55v48.448h71.947c-1.45 12.04-9.283 30.172-26.69 42.356l-.244 1.622l38.755 30.023l2.685.268c24.659-22.774 38.875-56.282 38.875-96.027" />
      <path fill="#34a853" d="M130.55 261.1c35.248 0 64.839-11.605 86.453-31.622l-41.196-31.913c-11.024 7.688-25.82 13.055-45.257 13.055c-34.523 0-63.824-22.773-74.269-54.25l-1.531.13l-40.298 31.187l-.527 1.465C35.393 231.798 79.49 261.1 130.55 261.1" />
      <path fill="#fbbc05" d="M56.281 156.37c-2.756-8.123-4.351-16.827-4.351-25.82c0-8.994 1.595-17.697 4.206-25.82l-.073-1.73L15.26 71.312l-1.335.635C5.077 89.644 0 109.517 0 130.55s5.077 40.905 13.925 58.602z" />
      <path fill="#eb4335" d="M130.55 50.479c24.514 0 41.05 10.589 50.479 19.438l36.844-35.974C195.245 12.91 165.798 0 130.55 0C79.49 0 35.393 29.301 13.925 71.947l42.211 32.783c10.59-31.477 39.891-54.251 74.414-54.251" />
    </svg>
  );
}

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
 * Sign in (/signin), one page with three tabs, each with only its own form. Sign in: email and password, plus GitHub,
 * Google and a one-time email link when set up. Sign up (?tab=signup): name, email and password, or GitHub or Google. Admin
 * (?tab=admin): the admin token; /admin/login forwards here. ?created=1 (just signed up) opens with a welcome.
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
  // The address itself opened the Admin tab (not a click on it), so ?next= is meant for the admin.
  const [openedOnAdmin, setOpenedOnAdmin] = useState(false);
  const [idle, setIdle] = useState(false);
  const [closed, setClosed] = useState(false);
  // ?changed=1: the password was just changed (or reset), which signs out everywhere.
  const [changed, setChanged] = useState(false);
  // ?created=1: just made an account (sign-up doesn't sign in), so welcome them first, then show the sign-in form.
  const [created, setCreated] = useState<Created | null>(null);
  const [welcomed, setWelcomed] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ signin: null, signup: null, admin: null });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const given = params.get("next");
    if (given && given.startsWith("/") && !given.startsWith("//") && !/^\/(signin|admin\/login)(?:[/?#]|$)/.test(given)) setNext(given);
    if (params.get("created") === "1") {
      // Read once: a second run (React's development check) finds nothing and keeps what the first one found.
      const made = takeCreated();
      setCreated((known) => made ?? known ?? {});
      if (made?.email) setEmail(made.email);
    }
    setTab(tabFrom(params));
    setOpenedOnAdmin(tabFrom(params) === "admin");
    setIdle(params.get("idle") === "1");
    setClosed(params.get("closed") === "1");
    setChanged(params.get("changed") === "1");
    noteSignInPage();
    const error = params.get("error");
    if (error) setProblem(error.slice(0, 200));
    void fetch("/api/auth/methods", { cache: "no-store" })
      .then((res) => res.json() as Promise<Methods>)
      .then((body) =>
        setMethods({ ready: Boolean(body.ready), github: Boolean(body.github), google: Boolean(body.google), email: Boolean(body.email), password: Boolean(body.password) }),
      )
      .catch(() => setMethods({ ready: false, github: false, google: false, email: false, password: false }));
  }, []);

  const isNew = tab === "signup";
  const welcoming = created !== null && !welcomed && tab === "signin" && !problem;

  // Move to the welcome when it opens, and into the form after it, so keyboards and screen readers follow.
  useEffect(() => {
    if (welcoming) document.getElementById("si-title")?.focus();
  }, [welcoming]);
  useEffect(() => {
    if (welcomed) (email ? passwordRef : emailRef).current?.focus();
  }, [welcomed]); // Only when the welcome closes, not as the email is typed.

  /** Create account (name, email, password), then type the emailed code, or sign in on /signin?created=1 without email; or sign in. */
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
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string; next?: string; created?: boolean; confirm?: boolean; mailed?: boolean };
      if (res.ok && body.ok) {
        // `confirm`: the code we emailed comes first, on its own page.
        window.location.assign(body.created && !body.confirm ? createdSignInUrl(body.next ?? next, { email: email.trim(), name: name.trim(), mailed: body.mailed }) : (body.next ?? next));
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

  const nothingSetUp = methods !== null && (!methods.ready || (!methods.github && !methods.google && !methods.email && !methods.password));
  const passwordOff = methods !== null && !methods.password;

  return (
    <AppShell active="signin">
      <div className="si-page">
        {welcoming ? (
          <section className="si-card si-door" aria-labelledby="si-title">
            <AccountCreated id="si-title" heading="h1" name={created.name} email={created.email} team={created.team} mailed={created.mailed}>
              <button type="button" className="np-primary" onClick={() => setWelcomed(true)}>
                Sign in to continue
              </button>
            </AccountCreated>
          </section>
        ) : (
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
                <>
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
                  <AdminSignInForm openedOnAdmin={openedOnAdmin} />
                </>
              ) : (
                <>
                  {next.startsWith("/careers/") && !problem ? (
                    <p className="si-idle" role="status">
                      {isNew ? "Create a free account to apply for this job." : "Sign in to apply for this job."} You&apos;ll go to the application form next.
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
                      {/* Google and GitHub only show once they are set up on this server (a greyed-out button looks broken). */}
                      {methods?.github || methods?.google ? (
                        <>
                          <div className="si-providers">
                            {methods.google ? (
                              <a className="si-github" href={`/api/auth/google?next=${encodeURIComponent(next)}${isNew ? "&signup=1" : ""}`}>
                                <GoogleMark />
                                {isNew ? "Sign up with Google" : "Continue with Google"}
                              </a>
                            ) : null}
                            {methods.github ? (
                              <a className="si-github" href={`/api/auth/github?next=${encodeURIComponent(next)}${isNew ? "&signup=1" : ""}`}>
                                <GithubMark />
                                {isNew ? "Sign up with GitHub" : "Continue with GitHub"}
                              </a>
                            ) : null}
                          </div>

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
                            ref={emailRef}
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
                            ref={passwordRef}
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
                        {isNew ? (
                          <p className="si-note si-legal">
                            By creating an account, you agree to our <a href="/terms">Terms of Service</a> and{" "}
                            <a href="/privacy">Privacy Policy</a>.
                          </p>
                        ) : null}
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
                      The server owner needs to add GitHub sign-in (GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET), Google sign-in
                      (GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET) or email (SMTP_URL and
                      REPORT_EMAIL_FROM).
                    </p>
                  ) : null}

                </>
              )}
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}

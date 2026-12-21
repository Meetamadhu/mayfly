"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { ClientTwoStepCard } from "@/components/client-two-step-card";
import { DeleteAccountCard, ProfileCard, type AccountSession } from "@/components/account-cards";

type Session = AccountSession;

/**
 * Your account (/account, also /password): name and email, then the password card: a signed-in client changes their password, or sets one if they signed up with GitHub or
 * an email link. Someone who forgot theirs asks the admin, who can set a new one in Admin → Accounts. Below it,
 * two-step sign-in (a code from an authenticator app), and last, deleting the account.
 */
export function PasswordPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : {}))
      .then((body: Session) => setSession(body))
      .catch(() => setSession({}));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    if (password !== again) {
      setProblem("The two new passwords don't match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/password/change", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current, password }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Your password wasn't changed. Try again.");
      setDone(true);
      setCurrent("");
      setPassword("");
      setAgain("");
      setSession((value) => (value ? { ...value, hasPassword: true } : value));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Your password wasn't changed. Try again.");
    }
    setBusy(false);
  }

  const signedIn = Boolean(session?.signedIn);
  const hasPassword = Boolean(session?.hasPassword);

  return (
    <AppShell active="password">
      <div className="si-page">
        {signedIn && session && !session.viewAs ? <ProfileCard session={session} onChange={setSession} /> : null}
        <section className="si-card" aria-labelledby="pw-title">
          <h1 id="pw-title">{hasPassword || !signedIn ? "Change password" : "Set a password"}</h1>
          {!session ? <p className="si-lede">Loading…</p> : null}
          {session && !signedIn ? (
            <p className="si-note">
              <a href="/signin?next=%2Fpassword">Sign in</a> to change your password. Forgot it? Use Forgot your password on the Sign in page, or ask us to set a new one for
              you.
            </p>
          ) : null}
          {signedIn ? (
            <>
              <p className="si-lede">
                {hasPassword
                  ? `For ${session?.user?.email ?? session?.user?.name}. You stay signed in here.`
                  : "You signed up without a password. Set one to sign in with your email and password too."}
              </p>
              {done ? (
                <p className="si-sent" role="status">
                  Your password is changed. Use the new one next time you sign in.
                </p>
              ) : null}
              {problem ? (
                <p className="error" role="alert">
                  {problem}
                </p>
              ) : null}
              <form className="si-form" onSubmit={(event) => void save(event)}>
                {hasPassword ? (
                  <>
                    <label htmlFor="pw-current">Current password</label>
                    <input
                      id="pw-current"
                      type={show ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={current}
                      onChange={(event) => setCurrent(event.target.value)}
                    />
                  </>
                ) : null}
                <label htmlFor="pw-new">New password</label>
                <span className="si-password">
                  <input
                    id="pw-new"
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
                <label htmlFor="pw-again">New password again</label>
                <input
                  id="pw-again"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={again}
                  onChange={(event) => setAgain(event.target.value)}
                />
                <button type="submit" className="np-primary" disabled={busy}>
                  {busy ? "Saving…" : hasPassword ? "Change password" : "Set password"}
                </button>
              </form>
            </>
          ) : null}
        </section>
        {signedIn && !session?.viewAs ? <ClientTwoStepCard /> : null}
        {signedIn && session && !session.viewAs ? <DeleteAccountCard session={session} /> : null}
      </div>
    </AppShell>
  );
}

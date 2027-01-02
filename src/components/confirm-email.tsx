"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { noteSignInPage } from "@/lib/tab-session";

type Who = { email: string | null; confirmed: boolean; sent: boolean; signedIn: boolean; ready: boolean };
type Answer = { ok?: boolean; code?: string; error?: string; next?: string };

const OFFLINE = "Couldn't reach Mayfly. Check your connection and try again.";

/**
 * Confirm your email (/signin/confirm): asks for the 6-digit code sent to the address. New accounts come here from Sign
 * up and can't go on without it. People who are signed in already come from their first sign-in or from live chat, and
 * can leave it for later.
 */
export function ConfirmEmail() {
  const [who, setWho] = useState<Who | null>(null);
  const [expired, setExpired] = useState(false);
  const [next, setNext] = useState("/board");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"" | "check" | "send">("");
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/auth/email-code", { credentials: "include", cache: "no-store" }).catch(() => null);
    if (res?.status === 401) return setExpired(true);
    const body = (await res?.json().catch(() => null)) as (Who & { ok?: boolean }) | null | undefined;
    if (!body?.ok) return setProblem(OFFLINE);
    setWho(body);
  }, []);

  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get("next");
    if (given && given.startsWith("/") && !given.startsWith("//") && !/^\/(signin|admin\/login)(?:[/?#]|$)/.test(given)) setNext(given);
    noteSignInPage();
    void load();
  }, [load]);

  async function post(path: string, body: object): Promise<Answer> {
    try {
      const res = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return (await res.json().catch(() => ({ error: "That didn't work. Try again." }))) as Answer;
    } catch {
      return { error: OFFLINE };
    }
  }

  async function check(event: FormEvent) {
    event.preventDefault();
    if (!code.trim() || busy) return;
    setBusy("check");
    setProblem(null);
    setNotice(null);
    const answer = await post("/api/auth/email-code", { code, next });
    if (answer.ok) {
      // The code can take longer than the time a sign-in page is remembered for (tab-session.ts).
      noteSignInPage();
      window.location.assign(answer.next ?? next);
      return;
    }
    setBusy("");
    if (answer.code === "expired") return setExpired(true);
    setProblem(answer.error ?? "That code didn't work. Try again.");
    if (answer.code === "over") {
      setCode("");
      setWho((now) => now && { ...now, sent: false });
    }
  }

  async function send() {
    if (busy) return;
    setBusy("send");
    setProblem(null);
    setNotice(null);
    const answer = await post("/api/auth/email-code/send", {});
    setBusy("");
    if (answer.code === "expired") return setExpired(true);
    if (!answer.ok) return setProblem(answer.error ?? "The code couldn't be sent. Try again in a moment.");
    setCode("");
    setNotice("We've sent a new code. Any earlier one has stopped working.");
    setWho((now) => now && { ...now, sent: true });
    document.getElementById("ce-code")?.focus();
  }

  const signIn = `/signin?next=${encodeURIComponent(next)}`;
  const address = <b className="ce-email">{who?.email}</b>;

  return (
    <AppShell active="signin">
      <div className="si-page">
        <section className="si-card" aria-labelledby="ce-title">
          <h1 id="ce-title">{who?.confirmed ? "Your email is confirmed" : "Confirm your email"}</h1>
          {expired ? (
            <>
              <p className="si-lede">This took too long. Sign in with your email and password, and we&apos;ll carry on from here.</p>
              <a className="np-primary si-continue" href={signIn}>Sign in</a>
            </>
          ) : !who ? (
            <p className={problem ? "si-problem" : "si-lede"} role={problem ? "alert" : "status"}>{problem ?? "Loading…"}</p>
          ) : who.confirmed || !who.email || (!who.ready && who.signedIn) ? (
            <a className="np-primary si-continue" href={who.signedIn ? next : signIn}>{who.signedIn ? "Continue" : "Sign in"}</a>
          ) : (
            <>
              <p className="si-lede">
                {who.sent ? (
                  <>We emailed a 6-digit code to {address}. Type it here{who.signedIn ? "" : " to finish"}. It works for 15 minutes.</>
                ) : who.signedIn ? (
                  <>We&apos;ll email a 6-digit code to {address}. Confirming shows the address is yours, so you can chat with us and get our news.</>
                ) : (
                  <>We need to check that {address} is yours. Get a 6-digit code by email, then type it here.</>
                )}
              </p>
              {problem ? <p className="si-problem" role="alert">{problem}</p> : null}
              {notice ? <p className="si-idle" role="status">{notice}</p> : null}
              {who.sent ? (
                <>
                  <form className="si-form" onSubmit={(event) => void check(event)}>
                    <label htmlFor="ce-code">6-digit code</label>
                    <input
                      id="ce-code"
                      className="tc-code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      autoFocus
                      maxLength={9}
                      placeholder="123456"
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                    />
                    <button type="submit" className="np-primary" disabled={busy !== ""}>{busy === "check" ? "Checking…" : "Confirm"}</button>
                  </form>
                  <p className="si-note">Nothing yet? Check your spam folder first.</p>
                  <button type="button" className="si-link" disabled={busy !== ""} onClick={() => void send()}>
                    {busy === "send" ? "Sending…" : "Send a new code"}
                  </button>
                </>
              ) : (
                <button type="button" className="np-primary si-continue" disabled={busy !== ""} onClick={() => void send()}>
                  {busy === "send" ? "Sending…" : "Email me a code"}
                </button>
              )}
              <p className="si-note">
                Wrong address? {who.signedIn ? <a href="/account">Change it in your account</a> : <a href="/signin?tab=signup">Sign up again with the right one</a>}.{" "}
                {who.signedIn ? null : <>Still stuck? <a href="/contact">Contact us</a>.</>}
              </p>
              {who.signedIn ? <p className="si-switch"><a href={next}>Not now</a></p> : null}
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}

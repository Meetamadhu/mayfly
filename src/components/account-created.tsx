"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { WELCOME_COOKIE } from "@/lib/signup-handoff";

/** "Welcome to Mayfly, Asha!": the confirmation that an account was made, with what it is. */
export function AccountCreated({
  id,
  heading: Heading,
  name,
  email,
  team,
  mailed,
  children,
}: {
  id: string;
  heading: "h1" | "h2";
  name?: string;
  email?: string;
  /** Joined by an invite: whose team, so there's no plan of their own to mention. */
  team?: string;
  /** A confirmation email is on its way to `email`. */
  mailed?: boolean;
  children: ReactNode;
}) {
  const first = name?.trim().split(/\s+/)[0];
  return (
    <div className="wm">
      <span className="wm-tick" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
      <Heading id={id} tabIndex={-1}>
        Welcome to Mayfly{first ? `, ${first}` : ""}!
      </Heading>
      <p>{team ? `Your account has been created and you've joined ${team}'s team.` : "Your account has been created."}</p>
      <dl>
        {email ? (
          <div>
            <dt>Account</dt>
            <dd>{email}</dd>
          </div>
        ) : null}
        {team ? null : (
          <div>
            <dt>Plan</dt>
            <dd>Sandbox, free</dd>
          </div>
        )}
      </dl>
      {mailed ? <p className="wm-mail">A confirmation email is on its way{email ? "" : " to you"}. If you don&apos;t see it, check your spam folder.</p> : null}
      {children}
    </div>
  );
}

/** The one-time "just made an account" cookie, removed as it's read so a refresh doesn't welcome them again. */
function takeWelcome() {
  const found = new RegExp(`(?:^|;\\s*)${WELCOME_COOKIE}=(1|mailed)(?:;|$)`).exec(document.cookie)?.[1];
  if (found) document.cookie = `${WELCOME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  return found;
}

/**
 * For an account made with Google, GitHub or an email link, which signs in straight away: the welcome opens once over
 * the first page. (Email and password accounts, and invites, get it on /signin?created=1 instead.)
 */
export function WelcomeDialog() {
  const [who, setWho] = useState<{ name?: string; email?: string; mailed: boolean } | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const welcome = takeWelcome();
    if (!welcome) return;
    void fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((res) => res.json() as Promise<{ signedIn?: boolean; user?: { name?: string; email?: string } }>)
      .then((body) => {
        if (body.signedIn) setWho({ name: body.user?.name, email: body.user?.email, mailed: welcome === "mailed" });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (who && ref.current && !ref.current.open) ref.current.showModal();
  }, [who]);

  if (!who) return null;
  return (
    <dialog ref={ref} className="wm-dialog" aria-labelledby="wm-title" onClose={() => setWho(null)}>
      <AccountCreated id="wm-title" heading="h2" name={who.name} email={who.email} mailed={who.mailed}>
        <button type="button" className="np-primary" autoFocus onClick={() => ref.current?.close()}>
          Get started
        </button>
      </AccountCreated>
    </dialog>
  );
}

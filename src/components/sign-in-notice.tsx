"use client";

import { useEffect, useState } from "react";

/**
 * Shown to visitors in place of a page that lists people's previews (Previews, Activity, Cost): those belong to
 * the accounts that own them, so a visitor is asked to sign in or create an account.
 */
export function SignInNotice({ title, text, compact = false }: { title: string; text: string; compact?: boolean }) {
  const [next, setNext] = useState("/board");
  useEffect(() => {
    setNext(window.location.pathname + window.location.search);
  }, []);
  const href = `/signin?next=${encodeURIComponent(next)}`;
  const signUpHref = `/signin?tab=signup&next=${encodeURIComponent(next)}`;
  return (
    <section className="sn-card" data-compact={compact ? "1" : undefined} aria-labelledby="sn-title">
      <h1 id="sn-title">{title}</h1>
      <p>{text}</p>
      <div className="sn-actions">
        <a className="np-primary" href={href}>
          Sign in
        </a>
        <a className="np-secondary" href={signUpHref}>
          Create an account
        </a>
      </div>
      <p className="sn-small">
        New to Mayfly? <a href="/">See how it works</a>.
      </p>
    </section>
  );
}

"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { FeedbackForm, FeedbackHeading, rememberFeedback } from "@/components/product-feedback";

type Session = { signedIn?: boolean; viewAs?: boolean; account?: { id?: string }; user?: { name: string; email?: string } };

/**
 * Send feedback (/feedback), opened from the account menu: a signed-in client rates Mayfly from 1 to 5 and can add a
 * comment. It lands in the admin's Messages inbox. Sending it here also stops the board card from asking.
 */
export function FeedbackPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : {}))
      .then((body: Session) => setSession(body))
      .catch(() => setSession({}));
  }, []);

  const userId = session?.account?.id;
  return (
    <AppShell active="feedback">
      <div className="fb-page">
        <section className="fb-card fb-page-card" aria-labelledby="fb-page-title">
          <div className="fb-top">
            <FeedbackHeading id="fb-page-title" level={1} />
          </div>
          {!session ? <p className="fb-hint">Loading…</p> : null}
          {session && !userId ? (
            <p className="fb-note">
              <a href="/signin?next=%2Ffeedback">Sign in</a> to send feedback. Not a client yet? Write to us from{" "}
              <a href="/contact">Contact us</a>.
            </p>
          ) : null}
          {session && userId && session.viewAs ? (
            <p className="fb-note">You&apos;re viewing Mayfly as this client, so feedback can&apos;t be sent from here.</p>
          ) : null}
          {session && userId && !session.viewAs ? (
            <FeedbackForm
              idPrefix="fb-page"
              autoFocus
              onSent={() => {
                rememberFeedback(userId, "sent");
                setSent(true);
              }}
            />
          ) : null}
          {sent ? (
            <p className="fb-after">
              <a href="/board">Back to your previews</a>
              <span aria-hidden="true">·</span>
              <a href="/contact">Need a reply? Contact us</a>
            </p>
          ) : userId && !session?.viewAs ? (
            <p className="fb-after fb-hint">
              Signed in as {session?.user?.email ?? session?.user?.name ?? "…"}. Feedback goes to the team&apos;s inbox with your name and
              email, so we can reply.
            </p>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}

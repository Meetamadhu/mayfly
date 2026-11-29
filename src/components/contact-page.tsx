"use client";

import { useState, type FormEvent } from "react";
import { MayflyMark } from "@/components/admin-header";
import { LINKEDIN_URL } from "@/lib/social";

type Field = "name" | "email" | "message";

const MAX_MESSAGE = 2000;

/**
 * The Contact us form: name, email and message, sent to this Mayfly server for its admins to read on the Messages
 * page. Used on /contact and in the Contact us popup on the home page. `onDone` adds a Close button after sending.
 */
export function ContactForm({ onDone }: { onDone?: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  // Hidden from people; bots that fill in every field fill this in too.
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: Field | null; text: string } | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, message, website }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; field?: Field; error?: string };
      if (!response.ok || !body.ok) {
        setError({ field: body.field ?? null, text: body.error ?? "The message wasn't sent. Try again in a moment." });
        return;
      }
      setSentTo(email.trim());
      setName("");
      setMessage("");
    } catch {
      setError({ field: null, text: "The message wasn't sent: Mayfly couldn't be reached. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  const invalid = (field: Field) => (error?.field === field ? true : undefined);

  return (
    <div className="ct-form-wrap">
    {sentTo ? (
      <div className="ct-card ct-sent" role="status">
        <h2>Message sent</h2>
        <p>
          Thanks. We&apos;ll reply to <strong>{sentTo}</strong>.
        </p>
        <div className="ct-actions">
          <button type="button" className="lp-btn-ghost ct-btn" onClick={() => setSentTo(null)}>
            Write another message
          </button>
          {onDone ? (
            <button type="button" className="lp-btn ct-btn" onClick={onDone}>
              Close
            </button>
          ) : (
            <a className="lp-btn ct-btn" href="/">
              Back to home
            </a>
          )}
        </div>
      </div>
    ) : (
      <form className="ct-card" onSubmit={(event) => void send(event)} noValidate>
        <label className="ct-field">
          <span>Name</span>
          <input
            name="name"
            autoComplete="name"
            value={name}
            maxLength={80}
            required
            aria-invalid={invalid("name")}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="ct-field">
          <span>Email</span>
          <input
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            maxLength={200}
            required
            aria-invalid={invalid("email")}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="ct-field">
          <span>Message</span>
          <textarea
            name="message"
            rows={6}
            value={message}
            maxLength={MAX_MESSAGE}
            required
            aria-invalid={invalid("message")}
            aria-describedby="ct-count"
            onChange={(event) => setMessage(event.target.value)}
          />
          <small id="ct-count" className="ct-count">
            {message.length.toLocaleString("en-IN")} / {MAX_MESSAGE.toLocaleString("en-IN")}
          </small>
        </label>
        <label className="ct-trap" aria-hidden="true">
          Website
          <input name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
        </label>
        {error ? (
          <p className="ct-error" role="alert">
            {error.text}
          </p>
        ) : null}
        <button type="submit" className="lp-btn ct-btn" disabled={busy}>
          {busy ? "Sending…" : "Send message"}
        </button>
      </form>
    )}
      <p className="ct-linkedin">
        Or follow and message us on{" "}
        <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
          LinkedIn
        </a>
        .
      </p>
    </div>
  );
}

export function ContactPage() {
  return (
    <main className="lp ct-page">
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <a className="lp-brand" href="/" aria-label="Mayfly home">
            <MayflyMark className="lp-brand-mark" />
            <span>mayfly</span>
          </a>
          <div className="lp-nav-actions">
            <a className="lp-signin" href="/">
              Home
            </a>
            <a className="lp-btn" href="/board">
              Open dashboard
            </a>
          </div>
        </div>
      </header>

      <section className="ct-wrap" aria-labelledby="ct-title">
        <ContactIntro />
        <ContactForm />
      </section>
    </main>
  );
}

/** The heading and the few lines above the form. */
export function ContactIntro({ titleId = "ct-title" }: { titleId?: string }) {
  return (
    <div className="ct-intro">
      <h1 id={titleId}>Contact us</h1>
      <p>
        Questions about Mayfly, a pilot for your team, Enterprise pricing or something that isn&apos;t working: write to
        us here and we&apos;ll reply by email.
      </p>
      <p className="ct-note">Your message goes to the Mayfly team only. We use your email address just to reply.</p>
    </div>
  );
}

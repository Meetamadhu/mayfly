"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { MayflyMark } from "@/components/admin-header";
import { LandingFooter } from "@/components/landing";
import { ThemeToggle } from "@/components/theme-toggle";
import { GITHUB_URL, LINKEDIN_URL } from "@/lib/social";

type Field = "name" | "email" | "message";

const MAX_MESSAGE = 2000;

/** Optional: the chosen topic is added as the message's first line, so the team sees it on the Messages page. */
const TOPICS = ["A pilot for my team", "Pricing or Enterprise", "Something isn't working", "Something else"];

/**
 * The Contact us form: name, email and message, sent to this Mayfly server for its admins to read on the Messages
 * page.
 */
export function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [topic, setTopic] = useState<string | null>(null);
  // Hidden from people; bots that fill in every field fill this in too.
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: Field | null; text: string } | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const sentRef = useRef<HTMLDivElement>(null);

  // After sending, bring the confirmation into view and move focus to it.
  useEffect(() => {
    if (!sentTo || !sentRef.current) return;
    sentRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    sentRef.current.focus({ preventScroll: true });
  }, [sentTo]);

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, message: topic ? `Topic: ${topic}\n\n${message.trim()}` : message, website }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; field?: Field; error?: string };
      if (!response.ok || !body.ok) {
        setError({ field: body.field ?? null, text: body.error ?? "The message wasn't sent. Try again in a moment." });
        return;
      }
      setSentTo(email.trim());
      setName("");
      setMessage("");
      setTopic(null);
    } catch {
      setError({ field: null, text: "The message wasn't sent: Mayfly couldn't be reached. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  const invalid = (field: Field) => (error?.field === field ? true : undefined);

  return (
    <>
    {sentTo ? (
      <div className="ct-card ct-sent" role="status" ref={sentRef} tabIndex={-1}>
        <h2>Message sent</h2>
        <p>
          Thanks. We&apos;ll reply to <strong>{sentTo}</strong>.
        </p>
        <div className="ct-actions">
          <button type="button" className="lp-btn-ghost ct-btn" onClick={() => setSentTo(null)}>
            Write another message
          </button>
          <a className="lp-btn ct-btn" href="/">
            Back to home
          </a>
        </div>
      </div>
    ) : (
      <form className="ct-card" onSubmit={(event) => void send(event)} noValidate>
        <h2 className="ct-card-title">Send us a message</h2>
        <fieldset className="ct-topics">
          <legend>What is it about?</legend>
          <div className="ct-topic-row">
            {TOPICS.map((item) => (
              <button
                key={item}
                type="button"
                className="ct-topic"
                aria-pressed={topic === item}
                onClick={() => setTopic((current) => (current === item ? null : item))}
              >
                {item}
              </button>
            ))}
          </div>
        </fieldset>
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
    </>
  );
}

/**
 * The Contact us page (/contact): the form, and the other ways to reach the team (LinkedIn, GitHub, the live
 * dashboard). Linked from the home page's top bar and footer.
 */
export function ContactPage() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    let cancelled = false;
    fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
      .then((response) => response.json())
      .then((body: { signedIn?: boolean }) => {
        if (!cancelled) setSignedIn(Boolean(body.signedIn));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function chooseTheme(next: "light" | "dark") {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("mayfly-theme", next);
    } catch {
      // Storage can be blocked. The choice still applies to this page.
    }
    setTheme(next);
  }

  const issues = `${GITHUB_URL.replace(/\/+$/, "")}/issues`;

  return (
    <main className="lp ct-page">
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <a className="lp-brand" href="/" aria-label="Mayfly home">
            <MayflyMark className="lp-brand-mark" />
            <span>mayfly</span>
          </a>
          <div className="lp-nav-actions">
            <ThemeToggle theme={theme} onChange={chooseTheme} />
            <a className="lp-nav-contact" href="/contact" aria-current="page">
              Contact us
            </a>
            <a className="lp-signin" href={signedIn ? "/admin" : "/admin/login"}>
              {signedIn ? "Admin" : "Sign in"}
            </a>
            <a className="lp-btn" href="/board">
              Open dashboard
            </a>
          </div>
        </div>
      </header>

      <section className="ct-hero" aria-labelledby="ct-title">
        <div className="ct-hero-inner">
          <h1 id="ct-title">Contact us</h1>
          <p>
            Want Mayfly for your team, a price for many repositories, or help with a preview that won&apos;t start? Tell
            us and we&apos;ll reply by email.
          </p>
        </div>
      </section>

      <section className="ct-wrap" aria-label="Write to us">
        <ContactForm />

        <aside className="ct-side" aria-labelledby="ct-other">
          <h2 id="ct-other">Other ways to reach us</h2>
          <a className="ct-way" href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
            <span className="ct-way-icon ct-way-linkedin" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.75h4v11H3zM9.5 9.75h3.8v1.5h.06c.53-1 1.83-2.06 3.77-2.06 4.03 0 4.77 2.65 4.77 6.1v5.46h-4v-4.84c0-1.16-.02-2.64-1.61-2.64-1.61 0-1.86 1.26-1.86 2.56v4.92h-4z" />
              </svg>
            </span>
            <span>
              <strong>LinkedIn</strong>
              <small>Follow Mayfly for updates, or send us a message there.</small>
            </span>
          </a>
          <a className="ct-way" href={issues} target="_blank" rel="noopener noreferrer">
            <span className="ct-way-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7.5v5.5M12 16.5v.01" />
              </svg>
            </span>
            <span>
              <strong>Report a bug on GitHub</strong>
              <small>Open an issue on the Mayfly repository, with what you did and what you saw.</small>
            </span>
          </a>
          <a className="ct-way" href="/board">
            <span className="ct-way-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2.5" />
                <path d="M3 9h18" />
              </svg>
            </span>
            <span>
              <strong>See it working first</strong>
              <small>Open the dashboard to look at the previews that are up right now.</small>
            </span>
          </a>
          <p className="ct-note">Your message goes to the Mayfly team only. We use your email address just to reply.</p>
        </aside>
      </section>

      <LandingFooter signedIn={signedIn} />
    </main>
  );
}

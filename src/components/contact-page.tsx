"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { CONTACT_EMAIL, CONTACT_PHONE, CONTACT_WHATSAPP, INSTAGRAM_HANDLE, INSTAGRAM_URL, LINKEDIN_URL, formatPhone } from "@/lib/social";

type Field = "name" | "email" | "message";

const MAX_MESSAGE = 2000;
/** The counter shows once a message gets near the limit. */
const COUNT_FROM = 1600;
/** How soon visitors are told to expect a reply. Change it here if the team's usual time is different. */
const REPLY_TIME = "2 working days";

/** Optional: the chosen topic is added as the message's first line, so the team sees it on the Messages page. */
const TOPICS = ["Book a demo", "Sales", "Team pilot", "Setup help", "Pricing", "Something broke", "Other"];
/** Links can open the form with a topic chosen: /contact?topic=setup. */
const TOPIC_LINKS: Record<string, string> = { setup: "Setup help", sales: "Sales", demo: "Book a demo" };

/**
 * The Contact us form: name, email and message, sent to this Mayfly server for its admins to read on the Messages
 * page.
 */
export function ContactForm({ topicLink }: { topicLink?: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [topic, setTopic] = useState<string | null>((topicLink && Object.hasOwn(TOPIC_LINKS, topicLink) && TOPIC_LINKS[topicLink]) || null);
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
      <form className="ct-card" aria-label="Send us a message" onSubmit={(event) => void send(event)} noValidate>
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
            rows={4}
            value={message}
            maxLength={MAX_MESSAGE}
            required
            aria-invalid={invalid("message")}
            aria-describedby={message.length >= COUNT_FROM ? "ct-count" : undefined}
            onChange={(event) => setMessage(event.target.value)}
          />
          {message.length >= COUNT_FROM ? (
            <small id="ct-count" className="ct-count">
              {message.length.toLocaleString("en-IN")} / {MAX_MESSAGE.toLocaleString("en-IN")}
            </small>
          ) : null}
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
        <div className="ct-submit">
          <button type="submit" className="lp-btn ct-btn" disabled={busy}>
            {busy ? "Sending…" : "Send message"}
          </button>
          <p className="ct-reassure">
            <strong>We usually reply within {REPLY_TIME}.</strong> Your message goes to the Mayfly team only, and we use
            your email address just to reply.
          </p>
        </div>
      </form>
    )}
    </>
  );
}

/**
 * The Contact us page (/contact): the form, and the other ways to reach the team (LinkedIn, Instagram, the live
 * dashboard). Linked from the home page's top bar and footer.
 */
export function ContactPage({ page = {}, topicLink }: { page?: Record<string, unknown>; topicLink?: string } = {}) {
  const text = (key: string) => (typeof page[key] === "string" ? (page[key] as string) : "");
  const email = text("salesEmail") || CONTACT_EMAIL;
  const supportEmail = text("supportEmail");

  // Inside the app shell (sidebar + top bar), like every other Mayfly page.
  return (
    <AppShell active="contact">
    <div className="lp ct-page ct-in-shell ws-in-shell">
      {/* The same page header as About us, Services and the other website pages. */}
      <header className="ws-hero" aria-labelledby="ct-title">
        <div className="ws-hero-inner">
          <p className="lp-kicker ws-kicker">Contact us</p>
          <h1 id="ct-title">{text("title") || "Contact us"}</h1>
          <p className="ws-lede">
            {text("intro") ||
              "Want Mayfly for your team, a price for many repositories, or help with a preview that won't start? Tell us and we'll reply by email."}
          </p>
        </div>
      </header>

      <section className="ct-wrap" aria-label="Write to us">
        <ContactForm topicLink={topicLink} />

        <aside className="ct-side" aria-labelledby="ct-other">
          <h2 id="ct-other">Other ways to reach us</h2>
          <ContactWay
            href={email ? `mailto:${email}` : null}
            title={supportEmail ? "Enquiries" : "Email"}
            text={email}
            icon={
              <span className="ct-way-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M3.5 6.5 12 13l8.5-6.5" />
                </svg>
              </span>
            }
          />
          <ContactWay
            href={supportEmail ? `mailto:${supportEmail}` : null}
            title="Customer support"
            text={supportEmail}
            icon={
              <span className="ct-way-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
                  <rect x="3" y="14" width="4" height="6" rx="1.5" />
                  <rect x="17" y="14" width="4" height="6" rx="1.5" />
                </svg>
              </span>
            }
          />
          <ContactWay
            href={text("phone") ? `tel:${text("phone").replace(/[^+0-9]/g, "")}` : CONTACT_PHONE ? `tel:+${CONTACT_PHONE}` : null}
            title="Phone"
            text={text("phone") || formatPhone(CONTACT_PHONE)}
            icon={
              <span className="ct-way-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />
                </svg>
              </span>
            }
          />
          <ContactWay
            href={CONTACT_WHATSAPP ? `https://wa.me/${CONTACT_WHATSAPP}` : null}
            title="WhatsApp"
            text={formatPhone(CONTACT_WHATSAPP)}
            external
            icon={
              <span className="ct-way-icon ct-way-whatsapp" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.3 4.8 4.9-1.3A9.8 9.8 0 1 0 12 2.2zm0 17.9a8.1 8.1 0 0 1-4.1-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A8.1 8.1 0 1 1 12 20.1zm4.5-6c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3a2.6 2.6 0 0 0-.8 1.9c0 1.1.8 2.2.9 2.4.1.2 1.6 2.4 3.8 3.4 1.4.6 2 .7 2.7.6.4-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.4-.3z" />
                </svg>
              </span>
            }
          />
          {text("address") || text("hours") ? (
            <div className="ct-way ws-contact-details">
              <span className="ct-way-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
                  <circle cx="12" cy="9.5" r="2.5" />
                </svg>
              </span>
              <span>
                {text("address") ? (
                  <>
                    <strong>Address</strong>
                    <small className="ws-pre">{text("address")}</small>
                  </>
                ) : null}
                {text("hours") ? (
                  <>
                    <strong>Support hours</strong>
                    <small>{text("hours")}</small>
                  </>
                ) : null}
                {text("mapLink") ? (
                  <a href={text("mapLink")} target="_blank" rel="noopener noreferrer">
                    Open in maps
                  </a>
                ) : null}
              </span>
            </div>
          ) : null}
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
          <a className="ct-way" href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
            <span className="ct-way-icon ct-way-instagram" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.2" cy="6.8" r="1.2" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span>
              <strong>Instagram</strong>
              <small>{INSTAGRAM_HANDLE ? `Follow @${INSTAGRAM_HANDLE}` : "Follow Mayfly"}</small>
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
              <strong>Your previews</strong>
              <small>Have an account? Sign in to see which previews are awake or asleep.</small>
            </span>
          </a>
        </aside>
      </section>

    </div>
    </AppShell>
  );
}

/**
 * One way to reach the team, shown only once its address or number is set: a live site shouldn't show
 * "Coming soon" cards.
 */
function ContactWay({ href, title, text, icon, external = false }: { href: string | null; title: string; text: string; icon: ReactNode; external?: boolean }) {
  if (!href) return null;
  const body = (
    <>
      {icon}
      <span>
        <strong>
          {title}
        </strong>
        <small>{text}</small>
      </span>
    </>
  );
  return external ? (
    <a className="ct-way" href={href} target="_blank" rel="noopener noreferrer">
      {body}
    </a>
  ) : (
    <a className="ct-way" href={href}>
      {body}
    </a>
  );
}

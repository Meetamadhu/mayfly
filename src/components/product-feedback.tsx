"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

const QUESTION = "How's Mayfly working for you?";
const SUBTITLE = "Takes ten seconds. Your answer goes straight to the team.";
const THANKS = "Thanks! We read every message.";
const MAX_COMMENT = 1000;
const RATINGS = [
  { value: 1, label: "Poor", face: "😞", tone: "low" },
  { value: 2, label: "Fair", face: "🙁", tone: "low" },
  { value: 3, label: "Okay", face: "😐", tone: "mid" },
  { value: 4, label: "Good", face: "🙂", tone: "high" },
  { value: 5, label: "Great", face: "😄", tone: "high" },
] as const;
const PROMPTS: Record<string, string> = {
  low: "What went wrong? Tell us and we'll look at it.",
  mid: "What would make it better?",
  high: "What do you like most? Anything still missing?",
};
/** Days an account has existed before the board asks for feedback (unless it already has a preview). */
const CARD_AFTER_DAYS = 3;
const cardKey = (userId: string) => `mayfly-feedback-card:${userId}`;

/** Remembers in this browser that the user answered or dismissed, so the board card doesn't ask again. */
export function rememberFeedback(userId: string, how: "dismissed" | "sent") {
  try {
    window.localStorage.setItem(cardKey(userId), how);
  } catch {
    // Ignore: the card just asks again next time.
  }
}

function FeedbackIcon() {
  return (
    <span className="fb-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
        <path d="M12 15.5s-3.5-2-3.5-4.3A1.8 1.8 0 0 1 12 10a1.8 1.8 0 0 1 3.5 1.2c0 2.3-3.5 4.3-3.5 4.3Z" />
      </svg>
    </span>
  );
}

/** The question with its icon and a line under it, for the feedback page and the board card. */
export function FeedbackHeading({ id, level = 2 }: { id: string; level?: 1 | 2 }) {
  const Title = level === 1 ? "h1" : "h2";
  return (
    <div className="fb-heading">
      <FeedbackIcon />
      <div>
        <Title id={id}>{QUESTION}</Title>
        <p>{SUBTITLE}</p>
      </div>
    </div>
  );
}

function Thanks() {
  return (
    <p className="fb-thanks" role="status">
      <span aria-hidden="true">💚</span> {THANKS}
    </p>
  );
}

/** The rating scale; once a rating is picked, an optional comment and Send. Feedback goes to the admin's Messages inbox. */
export function FeedbackForm({ idPrefix, onSent, autoFocus = false }: { idPrefix: string; onSent?: () => void; autoFocus?: boolean }) {
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const firstRating = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (autoFocus) firstRating.current?.focus();
  }, [autoFocus]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (rating === null) {
      setProblem("Pick a rating from 1 to 5.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/account/feedback", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment: comment.trim(), page: window.location.pathname.slice(0, 200) }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && body.ok) {
        setSent(true);
        onSent?.();
        return;
      }
      setProblem(body.error ?? "Your feedback wasn't sent. Try again.");
    } catch {
      setProblem("Couldn't reach Mayfly. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <Thanks />;

  const chosen = RATINGS.find((item) => item.value === rating);
  return (
    <form className="fb-form" onSubmit={(event) => void submit(event)}>
      <div className="fb-scale" role="group" aria-label="Your rating, 1 is poor and 5 is great">
        {RATINGS.map((item, index) => (
          <button
            key={item.value}
            ref={index === 0 ? firstRating : undefined}
            type="button"
            className="fb-rating"
            data-tone={item.tone}
            aria-pressed={rating === item.value}
            aria-label={`${item.value}, ${item.label}`}
            onClick={() => {
              setRating(item.value);
              setProblem(null);
            }}
          >
            <span className="fb-face" aria-hidden="true">
              {item.face}
            </span>
            <span className="fb-rating-label">
              <span className="fb-rating-num">{item.value}</span> {item.label}
            </span>
          </button>
        ))}
      </div>
      {chosen ? (
        <div className="fb-more">
          <div className="fb-field-head">
            <label className="fb-field-label" htmlFor={`${idPrefix}-comment`}>
              Anything to add? <span className="fb-optional">Optional</span>
            </label>
            <span className="fb-hint" aria-live="polite">
              {comment.length} / {MAX_COMMENT}
            </span>
          </div>
          <textarea
            id={`${idPrefix}-comment`}
            rows={3}
            maxLength={MAX_COMMENT}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={PROMPTS[chosen.tone]}
          />
          <div className="fb-actions">
            <button type="submit" className="is-btn is-btn-primary fb-send" disabled={busy}>
              {busy ? "Sending…" : "Send feedback"}
            </button>
            <span className="fb-hint">
              You picked <strong>{chosen.label.toLowerCase()}</strong>
            </span>
          </div>
        </div>
      ) : (
        <p className="fb-hint fb-pick">Pick a face to rate Mayfly.</p>
      )}
      {problem ? (
        <p className="si-problem fb-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

/**
 * On the board, once per user: asks the same question when the account is at least 3 days old or has a preview.
 * Dismissing or sending it is remembered in this browser for that user.
 */
export function BoardFeedbackCard({ previewCount }: { previewCount: number }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState<string | null>(null);
  const [hidden, setHidden] = useState(true);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { account?: { id?: string; createdAt?: string }; viewAs?: boolean } | null) => {
        if (cancelled || !body?.account?.id || body.viewAs) return;
        let done = false;
        try {
          done = Boolean(window.localStorage.getItem(cardKey(body.account.id)));
        } catch {
          // No storage: ask, as there's no way to remember the answer anyway.
        }
        setUserId(body.account.id);
        setCreatedAt(body.account.createdAt ?? null);
        setHidden(done);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function remember(how: "dismissed" | "sent") {
    if (userId) rememberFeedback(userId, how);
  }

  const old = createdAt ? Date.now() - Date.parse(createdAt) >= CARD_AFTER_DAYS * 24 * 60 * 60 * 1000 : false;
  if (!userId || hidden || (!old && previewCount < 1)) return null;

  return (
    <section className="fb-card" aria-labelledby="fb-card-title">
      <div className="fb-top">
        <FeedbackHeading id="fb-card-title" />
        <button
          type="button"
          className="is-close"
          aria-label={sent ? "Close" : "Dismiss"}
          onClick={() => {
            remember(sent ? "sent" : "dismissed");
            setHidden(true);
          }}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      {sent ? (
        <Thanks />
      ) : (
        <FeedbackForm
          idPrefix="fb-card"
          onSent={() => {
            remember("sent");
            setSent(true);
          }}
        />
      )}
    </section>
  );
}

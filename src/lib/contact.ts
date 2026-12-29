import { randomUUID } from "node:crypto";
import type { JobApplication } from "./site-content";

/**
 * Messages sent from the Contact us page (/contact). They are kept with the rest of Mayfly's state and read by
 * admins on the Messages page (/messages). A copy is emailed only when CONTACT_EMAIL_TO (Contact us) or
 * FEEDBACK_EMAIL_TO (feedback) is set along with the server's mail settings.
 *
 * What a visitor sends is plain text: it is length-limited, control characters are dropped, and pages show it as
 * text (React escapes it), never as HTML.
 */

export const MAX_NAME = 80;
export const MAX_EMAIL = 200;
export const MIN_MESSAGE = 10;
export const MAX_MESSAGE = 2000;
/** The newest messages kept; older ones are dropped when a new one arrives. */
export const KEPT_MESSAGES = 200;

export const MAX_FEEDBACK_COMMENT = 1000;
export const MAX_FEEDBACK_PAGE = 200;

export type MessageKind = "contact" | "feedback";

export type ContactMessage = {
  id: string;
  /** "contact" from the Contact us page; "feedback" from a signed-in user's "Send feedback". */
  kind: MessageKind;
  name: string;
  email: string;
  message: string;
  createdAt: string;
  read: boolean;
  /** Feedback only: 1 (poor) to 5 (great), the account that sent it and the page it was sent from. */
  rating?: number;
  userId?: string;
  page?: string;
};

export type ContactInput = { name: string; email: string; message: string };
export type FeedbackInput = { rating: number; comment: string; page?: string };

/** Control characters out (tabs and new lines kept in the message), spaces trimmed. */
function clean(value: unknown, keepLines: boolean) {
  if (typeof value !== "string") return "";
  const stripped = keepLines
    ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    : value.replace(/[\u0000-\u001F\u007F]/g, " ");
  return stripped.trim();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The cleaned message, or what is wrong with it (worded for the person filling in the form). */
export function parseContact(body: unknown): { ok: true; value: ContactInput } | { ok: false; field: keyof ContactInput; error: string } {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const name = clean(raw.name, false).replace(/\s+/g, " ");
  const email = clean(raw.email, false);
  const message = clean(raw.message, true).replace(/\n{4,}/g, "\n\n\n");
  if (!name) return { ok: false, field: "name", error: "Enter your name." };
  if (name.length > MAX_NAME) return { ok: false, field: "name", error: `Keep your name under ${MAX_NAME} characters.` };
  if (!email) return { ok: false, field: "email", error: "Enter your email address so we can reply." };
  if (email.length > MAX_EMAIL || !EMAIL.test(email)) {
    return { ok: false, field: "email", error: "Enter an email address like name@example.com." };
  }
  if (message.length < MIN_MESSAGE) {
    return { ok: false, field: "message", error: `Write at least ${MIN_MESSAGE} characters so we know what you need.` };
  }
  if (message.length > MAX_MESSAGE) {
    return { ok: false, field: "message", error: `Keep the message under ${MAX_MESSAGE.toLocaleString("en-IN")} characters.` };
  }
  return { ok: true, value: { name, email, message } };
}

function validRating(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

function validPage(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && value.length <= MAX_FEEDBACK_PAGE;
}

/** Product feedback from a signed-in user: { rating 1–5, comment?, page? }. Who sent it comes from the account. */
export function parseFeedback(body: unknown): { ok: true; value: FeedbackInput } | { ok: false; field: keyof FeedbackInput; error: string } {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!validRating(raw.rating)) return { ok: false, field: "rating", error: "Pick a rating from 1 to 5." };
  if (raw.comment !== undefined && raw.comment !== null && typeof raw.comment !== "string") {
    return { ok: false, field: "comment", error: "The comment should be text." };
  }
  const comment = clean(raw.comment, true).replace(/\n{4,}/g, "\n\n\n");
  if (comment.length > MAX_FEEDBACK_COMMENT) {
    return { ok: false, field: "comment", error: `Keep the comment under ${MAX_FEEDBACK_COMMENT.toLocaleString("en-IN")} characters.` };
  }
  let page: string | undefined;
  if (raw.page !== undefined && raw.page !== null && raw.page !== "") {
    const given = clean(raw.page, false);
    if (!validPage(given)) return { ok: false, field: "page", error: `The page should be a path on this site, under ${MAX_FEEDBACK_PAGE} characters.` };
    page = given;
  }
  return { ok: true, value: { rating: raw.rating, comment, ...(page ? { page } : {}) } };
}

/** Saved messages if they are well formed; damaged entries are dropped, not loaded. */
export function asMessages(value: unknown): ContactMessage[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const messages: ContactMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const m = item as Partial<ContactMessage>;
    if (typeof m.id !== "string" || !/^[0-9a-f-]{36}$/.test(m.id)) continue;
    if (typeof m.name !== "string" || typeof m.email !== "string" || typeof m.message !== "string") continue;
    if (typeof m.createdAt !== "string" || Number.isNaN(Date.parse(m.createdAt))) continue;
    // Messages saved before feedback existed have no kind: they came from the Contact us page.
    const feedback = m.kind === "feedback" && validRating(m.rating);
    messages.push({
      id: m.id,
      kind: feedback ? "feedback" : "contact",
      name: m.name.slice(0, MAX_NAME),
      email: m.email.slice(0, MAX_EMAIL),
      message: m.message.slice(0, MAX_MESSAGE),
      createdAt: m.createdAt,
      read: m.read === true,
      ...(feedback ? { rating: m.rating } : {}),
      ...(feedback && typeof m.userId === "string" && m.userId.length <= 64 ? { userId: m.userId } : {}),
      ...(feedback && validPage(m.page) ? { page: m.page } : {}),
    });
  }
  return messages.slice(0, KEPT_MESSAGES);
}

type NewMessage = ContactInput & { kind?: MessageKind; rating?: number; userId?: string; page?: string };

/** A new message at the top of the list, keeping at most KEPT_MESSAGES. */
export function addMessage(messages: ContactMessage[] | undefined, input: NewMessage, now = Date.now()) {
  const message: ContactMessage = { id: randomUUID(), ...input, kind: input.kind ?? "contact", createdAt: new Date(now).toISOString(), read: false };
  return { message, messages: [message, ...(messages ?? [])].slice(0, KEPT_MESSAGES) };
}

const RATING_WORDS = ["", "Poor", "Fair", "Okay", "Good", "Great"];
const MAIL_ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** The usable addresses in a setting that holds one address or a comma-separated list. */
function addressList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => MAIL_ADDRESS.test(item));
}

/** FEEDBACK_EMAIL_TO: where each piece of feedback is emailed. */
export function feedbackRecipients(env: Record<string, string | undefined> = process.env): string[] {
  return addressList(env["FEEDBACK_EMAIL_TO"]);
}

/** CONTACT_EMAIL_TO: where each Contact us message is emailed. */
export function contactRecipients(env: Record<string, string | undefined> = process.env): string[] {
  return addressList(env["CONTACT_EMAIL_TO"]);
}

/** The plain-text email for one piece of feedback. Reply-To is the sender's address when the account has one. */
export function feedbackEmail(message: ContactMessage): { subject: string; text: string; replyTo?: string } {
  const rating = message.rating ?? 0;
  const text = [
    `Rating: ${rating}/5 (${RATING_WORDS[rating] ?? "?"})`,
    "",
    "Comment:",
    message.message || "(no comment)",
    "",
    `Page: ${message.page ?? "(not given)"}`,
    `From: ${message.name} <${message.email || "no email"}>`,
    `Time: ${new Date(message.createdAt).toUTCString()}`,
    "",
    "Reply to this email to answer them. It's also in Messages on the admin board.",
  ].join("\n");
  return {
    subject: `Mayfly feedback: ${rating}/5 from ${message.name}`,
    text,
    ...(MAIL_ADDRESS.test(message.email) ? { replyTo: message.email } : {}),
  };
}

/** The plain-text email for one Contact us message. Replying reaches the visitor, at the address they typed. */
export function contactEmail(message: ContactMessage): { subject: string; text: string; replyTo?: string } {
  const text = [
    message.message,
    "",
    `From: ${message.name} <${message.email}>`,
    `Time: ${new Date(message.createdAt).toUTCString()}`,
    "",
    "Sent from the Contact us page. Reply to this email to answer them. It's also in Messages on the admin board.",
  ].join("\n");
  return {
    subject: `Mayfly contact: message from ${message.name}`,
    text,
    ...(MAIL_ADDRESS.test(message.email) ? { replyTo: message.email } : {}),
  };
}

/** Where job applications go unless APPLICATION_EMAIL_TO says otherwise. */
const HR_ADDRESS = "hr@mayflypreviews.cv";

/** APPLICATION_EMAIL_TO: where each job application is emailed. Not set means the HR address; set but empty means nowhere. */
export function applicationRecipients(env: Record<string, string | undefined> = process.env): string[] {
  return addressList(env["APPLICATION_EMAIL_TO"] ?? HR_ADDRESS);
}

/** The plain-text email for one job application. Replying reaches the applicant, at the address they typed. */
export function applicationEmail(application: JobApplication): { subject: string; text: string; replyTo?: string } {
  const text = [
    `Job: ${application.jobTitle}`,
    `Name: ${application.name}`,
    `Email: ${application.email}`,
    ...(application.phone ? [`Phone: ${application.phone}`] : []),
    ...(application.link ? [`Link: ${application.link}`] : []),
    `Resume: ${application.resume ? "attached" : "not given"}`,
    ...(application.note ? ["", application.note] : []),
    "",
    `Time: ${new Date(application.createdAt).toUTCString()}`,
    "",
    "Sent from the Careers page. Reply to this email to answer them. It's also in Admin, under Website, Job applications.",
  ].join("\n");
  return {
    subject: `Job application: ${application.name} for ${application.jobTitle}`,
    text,
    ...(MAIL_ADDRESS.test(application.email) ? { replyTo: application.email } : {}),
  };
}

/** Whether an address someone typed is safe to send to: one plain address, with nothing that could add another. */
export function isMailAddress(value: string) {
  return MAIL_ADDRESS.test(value);
}

/** A sliding-window limit: at most `max` hits per `windowMs` for each key. */
/**
 * Counts only failures (such as wrong passwords) per key: blocked() is true once `max` failures fall inside the
 * window; clear() forgets a key after a success.
 */
export function createFailureCounter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, now: number) => (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  return {
    blocked(key: string, now = Date.now()) {
      return recent(key, now).length >= max;
    },
    fail(key: string, now = Date.now()) {
      const times = recent(key, now);
      times.push(now);
      hits.set(key, times);
      if (hits.size > 5000) {
        for (const [k, list] of hits) if (!list.some((at) => now - at < windowMs)) hits.delete(k);
      }
    },
    clear(key: string) {
      hits.delete(key);
    },
  };
}

export function createLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now = Date.now()) => {
    const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    // Forget keys nobody has used for a while so the map can't grow without end.
    if (hits.size > 5000) {
      for (const [k, times] of hits) if (!times.some((at) => now - at < windowMs)) hits.delete(k);
    }
    return true;
  };
}

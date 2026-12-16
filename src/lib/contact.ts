import { randomUUID } from "node:crypto";

/**
 * Messages sent from the Contact us page (/contact). They are kept with the rest of Mayfly's state and read by
 * admins on the Messages page (/messages). Nothing is emailed and nothing goes to another service.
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

export type ContactMessage = {
  id: string;
  name: string;
  email: string;
  message: string;
  createdAt: string;
  read: boolean;
};

export type ContactInput = { name: string; email: string; message: string };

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
    messages.push({
      id: m.id,
      name: m.name.slice(0, MAX_NAME),
      email: m.email.slice(0, MAX_EMAIL),
      message: m.message.slice(0, MAX_MESSAGE),
      createdAt: m.createdAt,
      read: m.read === true,
    });
  }
  return messages.slice(0, KEPT_MESSAGES);
}

/** A new message at the top of the list, keeping at most KEPT_MESSAGES. */
export function addMessage(messages: ContactMessage[] | undefined, input: ContactInput, now = Date.now()) {
  const message: ContactMessage = { id: randomUUID(), ...input, createdAt: new Date(now).toISOString(), read: false };
  return { message, messages: [message, ...(messages ?? [])].slice(0, KEPT_MESSAGES) };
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

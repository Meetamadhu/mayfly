/**
 * After a new account is made with a password, the browser goes to /signin?created=1 for the welcome, then signs in.
 * Who was welcomed is handed over in this tab's sessionStorage (never the address bar) and is removed once read.
 */

const KEY = "mayfly-created";

/** Set by the server ("1" or "mailed") when a new account is signed in straight away; WelcomeDialog reads it once. */
export const WELCOME_COOKIE = "mayfly_welcome";

export interface Created {
  email?: string;
  name?: string;
  /** Joined by an invite: the team owner's name. */
  team?: string;
  /** A confirmation email is on its way. */
  mailed?: boolean;
}

export function createdSignInUrl(next: string, created: Created) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(created));
  } catch {
    // No storage: the welcome just has no name, and the form starts empty.
  }
  return `/signin?created=1&next=${encodeURIComponent(next)}`;
}

export function takeCreated(): Created | null {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Record<string, unknown> | null;
    window.sessionStorage.removeItem(KEY);
    if (!raw || typeof raw !== "object") return null;
    const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : undefined);
    return { email: text(raw.email), name: text(raw.name), team: text(raw.team), mailed: raw.mailed === true };
  } catch {
    return null;
  }
}

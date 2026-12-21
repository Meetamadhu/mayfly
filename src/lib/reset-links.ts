import { createHash, randomBytes } from "node:crypto";

/**
 * Password reset links for a server with no email: the admin makes a one-time link for a client in Admin → Accounts
 * and sends it themselves (WhatsApp, chat). The client opens it, picks a new password and is signed in.
 * Stored only as a hash of the token; a link lasts 24 hours and works once. A new link replaces the old one.
 */

export const RESET_LINK_SECONDS = 24 * 60 * 60;
/** A link Mayfly emails after "Forgot password" lasts an hour. */
export const EMAILED_RESET_LINK_SECONDS = 60 * 60;
const MAX_LINKS = 500;

export interface ResetLink {
  hash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  /** Sent to the account's email ("Forgot password"), so using it also proves the person owns that email. */
  byEmail?: true;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function iso(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

export function asResetLinks(value: unknown, now = Date.now()): ResetLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: ResetLink[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const createdAt = iso(r.createdAt);
    const expiresAt = iso(r.expiresAt);
    if (typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash)) continue;
    if (typeof r.userId !== "string" || !/^[\w-]{1,64}$/.test(r.userId)) continue;
    if (!createdAt || !expiresAt || Date.parse(expiresAt) <= now) continue;
    links.push({ hash: r.hash, userId: r.userId, createdAt, expiresAt, ...(r.byEmail === true ? { byEmail: true as const } : {}) });
  }
  return links.slice(-MAX_LINKS);
}

/** A new link for a user; the caller drops the user's older links (see withResetLink). */
export function newResetLink(userId: string, nowMs = Date.now(), options: { byEmail?: boolean } = {}) {
  const token = randomBytes(24).toString("base64url");
  const seconds = options.byEmail ? EMAILED_RESET_LINK_SECONDS : RESET_LINK_SECONDS;
  const link: ResetLink = {
    hash: hashToken(token),
    userId,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + seconds * 1000).toISOString(),
    ...(options.byEmail ? { byEmail: true as const } : {}),
  };
  return { token, link };
}

/** The links with this user's old ones replaced by the new one. */
export function withResetLink(links: ResetLink[] | undefined, link: ResetLink) {
  return [...(links ?? []).filter((item) => item.userId !== link.userId), link].slice(-MAX_LINKS);
}

/** The live link for a token, or null. */
export function findResetLink(links: ResetLink[] | undefined, token: unknown, nowMs = Date.now()) {
  if (typeof token !== "string" || !token || token.length > 100) return null;
  const hash = hashToken(token);
  const found = (links ?? []).find((link) => link.hash === hash);
  if (!found || Date.parse(found.expiresAt) <= nowMs) return null;
  return found;
}

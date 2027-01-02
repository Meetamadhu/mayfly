import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { asEmailCode, type EmailCode } from "./email-code";
import { asAdminTwoStepPending, asUserTwoStep, type AdminTwoStepPending, type UserTwoStep } from "./two-step";

/**
 * User accounts (step 1: signing in). People sign in with GitHub, Google or a password, or with a one-time link sent to their email.
 * A signed-in user is separate from the admin token: admins keep signing in at /signin?tab=admin.
 *
 * Users live in the saved state (`users`). One-time email links live there too (`loginLinks`), stored only as a
 * hash, so a copy of the state can't be used to sign in.
 */

export const USER_COOKIE = "mayfly_user";
/** Signed-in sessions end after this long without use (any page or request renews it; see renewUserSession). */
export const IDLE_SECONDS = 30 * 60;
export const USER_SESSION_SECONDS = IDLE_SECONDS;
/** How long an emailed sign-in link works. */
export const LOGIN_LINK_SECONDS = 15 * 60;
const MAX_USERS = 10000;
const MAX_LINKS = 500;

export interface User {
  id: string;
  name: string;
  email?: string;
  githubId?: number;
  githubLogin?: string;
  /** Google's id for this person ("sub"): it never changes, unlike their email. */
  googleId?: string;
  avatarUrl?: string;
  createdAt: string;
  lastSignInAt?: string;
  /** "scrypt$salt$hash" for accounts made with a password. Never sent to a browser. */
  passwordHash?: string;
  /** Set when this person joined a client's team: the owner's user id, whose previews and billing they use. */
  teamOwnerId?: string;
  /** "admin": a team member the owner trusts to invite people and add credit. Only with teamOwnerId. */
  teamRole?: "admin";
  /** Set when the Mayfly admin paused this account (e.g. unpaid): no sign-in, no new previews. Team members too. */
  suspendedAt?: string;
  /**
   * Raised whenever this person's existing sign-ins must stop working (a new password, a reset link, the admin
   * setting a password). Sessions are signed with it, so older ones no longer check out. Absent means 0.
   */
  sessionVersion?: number;
  /**
   * Set on an account made on the Sign up form with an email and password: nobody has shown yet that they own that
   * email. When the email's owner first proves it (an email link, or GitHub with that verified email), the account
   * becomes theirs: the password set on the form is removed and every earlier sign-in ends.
   */
  emailUnverified?: true;
  /**
   * Signed up with a password while this server could send email: no sign-in until they type the code emailed to them.
   * Accounts from before codes existed don't have it; they are only asked (emailCodeAskedAt), once. Goes when the email
   * is proven, or when an admin sets their password.
   */
  confirmFirst?: true;
  /** The code emailed to them, until it is used or runs out. Only its hash is kept. */
  emailCode?: EmailCode;
  emailCodeAskedAt?: string;
  /**
   * A change of email this person asked for, waiting for them to open the link Mayfly emailed to the new address.
   * Only a hash of the link's token is kept. The email changes when the link is opened, within an hour.
   */
  emailChange?: { email: string; hash: string; expiresAt: string };
  /**
   * Two-step sign-in, turned on by this person: after their password, email link or GitHub, a 6-digit code from an
   * authenticator app (or a one-time recovery code) is asked for. Never sent to a browser.
   */
  twoStep?: UserTwoStep;
  /** A two-step secret made in setup, waiting for its first code. */
  twoStepPending?: AdminTwoStepPending;
  /** They asked not to get announcements by email. Emails about their own account still come. */
  emailOptOut?: true;
  /** When they were last emailed an announcement, so the admin can leave out people who already got one. */
  announcedAt?: string;
  /** Where this person first came to the website from, such as "Google" or "Direct" (site-stats.ts). Only for the admin. */
  source?: string;
}

export interface LoginLink {
  /** sha256 of the token in the link. */
  hash: string;
  email: string;
  next: string;
  expiresAt: string;
  /** The name typed on "Create account", used only if this email has no account yet. */
  name?: string;
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

/** Google's ids are up to 255 ASCII characters (digits, in practice). */
const GOOGLE_ID = /^[\w.-]{1,255}$/;

/** A tidy, lower-case email address, or null. */
export function cleanEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 200 || !EMAIL.test(email)) return null;
  return email;
}

/** Only pages on this site, so a sign-in link can't send someone elsewhere. */
export function safeNext(value: unknown): string {
  if (typeof value !== "string") return "/board";
  const next = value.trim();
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.length > 300) return "/board";
  if (/[\u0000-\u001f]/.test(next)) return "/board";
  // Never back to a sign-in page itself.
  if (/^\/(signin|admin\/login)(?:[/?#]|$)/.test(next)) return "/board";
  return next;
}

function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

/** A display name typed by a person: one line, at most 80 characters, no angle brackets. */
export function cleanName(value: unknown) {
  const name = text(value, 80)?.replace(/[\u0000-\u001f<>]/g, "").trim();
  return name || undefined;
}

function isoOrUndefined(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

/** A saved source: a short plain name, as sourceName (site-stats.ts) writes it. */
function asSource(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(value) ? value : undefined;
}

function asEmailChange(value: unknown): User["emailChange"] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Record<string, unknown>;
  const email = cleanEmail(r.email);
  const expiresAt = isoOrUndefined(r.expiresAt);
  if (!email || typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash) || !expiresAt) return undefined;
  if (Date.parse(expiresAt) <= Date.now()) return undefined;
  return { email, hash: r.hash, expiresAt };
}

export function asUsers(value: unknown): User[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const users: User[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const id = text(r.id, 64);
    const name = text(r.name, 120);
    const createdAt = isoOrUndefined(r.createdAt);
    if (!id || !/^[\w-]+$/.test(id) || !name || !createdAt || seen.has(id)) continue;
    const email = cleanEmail(r.email) ?? undefined;
    const githubId = typeof r.githubId === "number" && Number.isInteger(r.githubId) && r.githubId > 0 ? r.githubId : undefined;
    const googleId = typeof r.googleId === "string" && GOOGLE_ID.test(r.googleId) ? r.googleId : undefined;
    if (!email && !githubId && !googleId) continue;
    seen.add(id);
    users.push({
      id,
      name,
      ...(email ? { email } : {}),
      ...(githubId ? { githubId } : {}),
      ...(text(r.githubLogin, 80) ? { githubLogin: text(r.githubLogin, 80) } : {}),
      ...(googleId ? { googleId } : {}),
      ...(typeof r.avatarUrl === "string" && /^https:\/\//.test(r.avatarUrl) ? { avatarUrl: r.avatarUrl.slice(0, 400) } : {}),
      createdAt,
      ...(isoOrUndefined(r.lastSignInAt) ? { lastSignInAt: isoOrUndefined(r.lastSignInAt) } : {}),
      ...(typeof r.passwordHash === "string" && PASSWORD_HASH.test(r.passwordHash) ? { passwordHash: r.passwordHash } : {}),
      ...(typeof r.teamOwnerId === "string" && /^[\w-]{1,64}$/.test(r.teamOwnerId) && r.teamOwnerId !== id ? { teamOwnerId: r.teamOwnerId } : {}),
      ...(typeof r.teamOwnerId === "string" && r.teamRole === "admin" ? { teamRole: "admin" as const } : {}),
      ...(isoOrUndefined(r.suspendedAt) ? { suspendedAt: isoOrUndefined(r.suspendedAt) } : {}),
      ...(typeof r.sessionVersion === "number" && Number.isInteger(r.sessionVersion) && r.sessionVersion > 0 ? { sessionVersion: r.sessionVersion } : {}),
      ...(r.emailUnverified === true ? { emailUnverified: true as const } : {}),
      ...(r.emailUnverified === true && r.confirmFirst === true ? { confirmFirst: true as const } : {}),
      ...(asEmailCode(r.emailCode) ? { emailCode: asEmailCode(r.emailCode) } : {}),
      ...(isoOrUndefined(r.emailCodeAskedAt) ? { emailCodeAskedAt: isoOrUndefined(r.emailCodeAskedAt) } : {}),
      ...(asEmailChange(r.emailChange) ? { emailChange: asEmailChange(r.emailChange) } : {}),
      ...(asUserTwoStep(r.twoStep) ? { twoStep: asUserTwoStep(r.twoStep) } : {}),
      ...(asAdminTwoStepPending(r.twoStepPending) ? { twoStepPending: asAdminTwoStepPending(r.twoStepPending) } : {}),
      ...(r.emailOptOut === true ? { emailOptOut: true as const } : {}),
      ...(isoOrUndefined(r.announcedAt) ? { announcedAt: isoOrUndefined(r.announcedAt) } : {}),
      ...(asSource(r.source) ? { source: asSource(r.source) } : {}),
    });
    if (users.length >= MAX_USERS) break;
  }
  return users;
}

export function asLoginLinks(value: unknown, now = Date.now()): LoginLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: LoginLink[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const email = cleanEmail(r.email);
    const expiresAt = isoOrUndefined(r.expiresAt);
    if (typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash) || !email || !expiresAt) continue;
    if (Date.parse(expiresAt) <= now) continue;
    const name = cleanName(r.name);
    links.push({ hash: r.hash, email, next: safeNext(r.next), expiresAt, ...(name ? { name } : {}) });
  }
  return links.slice(-MAX_LINKS);
}

/** The key that signs user sessions. Read at runtime; empty means accounts can't be used on this server. */
function sessionSecret(env: Record<string, string | undefined> = process.env) {
  const configured = (env["MAYFLY_SESSION_SECRET"] ?? env["MAYFLY_SECRETS_KEY"] ?? env["MAYFLY_ADMIN_TOKEN"] ?? "").trim();
  if (!configured) return null;
  return createHash("sha256").update(`mayfly-user-session:${configured}`).digest();
}

export function accountsReady(env: Record<string, string | undefined> = process.env) {
  return sessionSecret(env) !== null;
}

function mac(key: Buffer, payload: string) {
  return createHmac("sha256", key).update(payload).digest("hex");
}

/** Cookie value for a signed-in user: `<id>.<expiry>.<mac>`. */
export function issueUserSession(userId: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  if (!key) return null;
  const expiry = String(Math.floor(nowMs / 1000) + USER_SESSION_SECONDS);
  const payload = `${userId}.${expiry}`;
  return `${payload}.${mac(key, signedPart(userId, expiry))}`;
}

/** What a session's signature covers: id, expiry and, once raised, the account's session version. */
function signedPart(userId: string, expiry: string) {
  const version = sessionVersions.get(userId) ?? 0;
  return version > 0 ? `${userId}.${expiry}.v${version}` : `${userId}.${expiry}`;
}

/** Each account's session version (see User.sessionVersion), kept up to date like the paused accounts below. */
let sessionVersions = new Map<string, number>();

/** A copy of the user whose earlier sign-ins all stop working. Save it, then issue the current browser a new session. */
export function withNewSessionVersion<T extends User>(user: T): T {
  const next = (user.sessionVersion ?? 0) + 1;
  sessionVersions.set(user.id, next);
  return { ...user, sessionVersion: next };
}

/**
 * A fresh session value for a valid session cookie that has been in use for over a minute, so the 30-minute idle
 * limit counts from the latest request. Null when the cookie is missing, invalid, expired or still fresh.
 */
export function renewUserSession(value: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const id = userIdFromSession(value, nowMs, env);
  if (!id) return null;
  const expiry = Number(value.split(".")[1]);
  if (expiry * 1000 - nowMs > (USER_SESSION_SECONDS - 60) * 1000) return null;
  return issueUserSession(id, nowMs, env);
}

/** The user id in a valid, unexpired session cookie, or null. */
/**
 * Accounts the admin paused, and the members of paused teams. Kept up to date whenever the state is loaded or saved
 * (see store.ts), so a paused client's sign-in stops working on their next request.
 */
let pausedIds = new Set<string>();

export function notePausedAccounts(users: User[] | undefined) {
  sessionVersions = new Map((users ?? []).filter((user) => user.sessionVersion).map((user) => [user.id, user.sessionVersion as number]));
  const paused = new Set((users ?? []).filter((user) => user.suspendedAt).map((user) => user.id));
  for (const user of users ?? []) if (user.teamOwnerId && paused.has(user.teamOwnerId)) paused.add(user.id);
  pausedIds = paused;
}

/** True when this account, or the team it belongs to, is paused. */
export function isPaused(users: User[] | undefined, userId: string) {
  const user = users?.find((item) => item.id === userId);
  if (!user) return false;
  if (user.suspendedAt) return true;
  return Boolean(user.teamOwnerId && users?.find((item) => item.id === user.teamOwnerId)?.suspendedAt);
}

export function userIdFromSession(value: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const id = sessionUserId(value, nowMs, env);
  return id && pausedIds.has(id) ? null : id;
}

function sessionUserId(value: string, nowMs: number, env: Record<string, string | undefined>) {
  const key = sessionSecret(env);
  if (!key || !value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [id, expiry, presented] = parts;
  if (!/^[\w-]{1,64}$/.test(id) || !/^[0-9]+$/.test(expiry)) return null;
  const expected = Buffer.from(mac(key, signedPart(id, expiry)));
  const given = Buffer.from(presented);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Number(expiry) * 1000 <= nowMs) return null;
  return id;
}

/**
 * "View as client" tokens for the admin (server/middleware/view-as.ts). Signed with their own key, so a view-as
 * token can never be used as a client's sign-in cookie, even if it leaks (for example to a preview app).
 */
function viewAsKey(env: Record<string, string | undefined>) {
  const key = sessionSecret(env);
  return key ? createHash("sha256").update("mayfly-view-as:").update(key).digest() : null;
}

export function issueViewAsToken(userId: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = viewAsKey(env);
  if (!key) return null;
  const payload = `va.${userId}.${Math.floor(nowMs / 1000) + USER_SESSION_SECONDS}`;
  return `${payload}.${mac(key, payload)}`;
}

/** The client a valid, unexpired view-as token is for (null when paused, invalid or expired). */
export function userIdFromViewAs(value: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = viewAsKey(env);
  if (!key || !value) return null;
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "va") return null;
  const [, id, expiry, presented] = parts;
  if (!/^[\w-]{1,64}$/.test(id) || !/^[0-9]+$/.test(expiry)) return null;
  const expected = Buffer.from(mac(key, `va.${id}.${expiry}`));
  const given = Buffer.from(presented);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Number(expiry) * 1000 <= nowMs) return null;
  return pausedIds.has(id) ? null : id;
}

/**
 * The code in an announcement's "Stop these emails" link. It works without signing in, and doesn't run out, since people
 * open old emails. Signed with its own key, so it does nothing else.
 */
export function unsubscribeToken(userId: string, env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  return key ? mac(createHash("sha256").update("mayfly-unsubscribe:").update(key).digest(), userId) : null;
}

export function unsubscribeTokenFits(userId: string, token: string) {
  const expected = Buffer.from(unsubscribeToken(userId) ?? "");
  const given = Buffer.from(token);
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Half-way sign-ins: the first step checked out, and a code is still to come. Each kind is signed with its own key (so it
 * is never a sign-in, nor the other kind) and with the account's session version (so a new password or an admin reset
 * cancels it), and is kept in its own short cookie, only sent to the address that takes the code.
 */
function halfway(kind: { prefix: string; label: string; cookie: string; path: string; seconds: number }) {
  const keyOf = (env: Record<string, string | undefined>) => {
    const key = sessionSecret(env);
    return key ? createHash("sha256").update(kind.label).update(key).digest() : null;
  };
  return {
    issue(userId: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
      const key = keyOf(env);
      if (!key) return null;
      const expiry = String(Math.floor(nowMs / 1000) + kind.seconds);
      return `${kind.prefix}.${userId}.${expiry}.${mac(key, `${kind.prefix}.${signedPart(userId, expiry)}`)}`;
    },
    /** The account a valid, unexpired half-way sign-in is for, or null (also when the account is paused). */
    read(value: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
      const key = keyOf(env);
      if (!key || !value) return null;
      const parts = value.split(".");
      if (parts.length !== 4 || parts[0] !== kind.prefix) return null;
      const [, id, expiry, presented] = parts;
      if (!/^[\w-]{1,64}$/.test(id) || !/^[0-9]+$/.test(expiry)) return null;
      const expected = Buffer.from(mac(key, `${kind.prefix}.${signedPart(id, expiry)}`));
      const given = Buffer.from(presented);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      if (Number(expiry) * 1000 <= nowMs) return null;
      return pausedIds.has(id) ? null : id;
    },
    cookie(value: string, maxAge: number) {
      const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
      return `${kind.cookie}=${value}; HttpOnly; SameSite=Lax; Path=${kind.path}; Max-Age=${maxAge}${secure}`;
    },
  };
}

/** Two-step sign-in: the password, email link or GitHub checked out, and the authenticator app's code is still to come. */
export const TWO_STEP_COOKIE = "mayfly_two_step";
export const TWO_STEP_SECONDS = 10 * 60;
const twoStep = halfway({ prefix: "ts", label: "mayfly-two-step:", cookie: TWO_STEP_COOKIE, path: "/api/auth/two-step", seconds: TWO_STEP_SECONDS });
export const issueTwoStepToken = twoStep.issue;
export const userIdFromTwoStepToken = twoStep.read;
export const twoStepCookie = twoStep.cookie;

/** A new account (User.confirmFirst): they signed up, or their password checked out, and the emailed code is still to come. */
export const CONFIRM_COOKIE = "mayfly_confirm_email";
export const CONFIRM_SECONDS = 60 * 60;
const confirmEmail = halfway({ prefix: "ec", label: "mayfly-confirm-email:", cookie: CONFIRM_COOKIE, path: "/api/auth/email-code", seconds: CONFIRM_SECONDS });
export const issueConfirmToken = confirmEmail.issue;
export const userIdFromConfirmToken = confirmEmail.read;
export const confirmCookie = confirmEmail.cookie;

/** The key for hashing emailed codes: six digits alone could be guessed from a plain hash in a copy of the saved state. */
export function emailCodeKey(env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  return key ? createHash("sha256").update("mayfly-email-code:").update(key).digest() : null;
}

export function userCookie(value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  // No Max-Age on sign-in: a browser-session cookie, so closing the browser signs the user out.
  // The signed value still carries its own expiry. Max-Age=0 clears it on sign-out.
  const lifetime = maxAge > 0 ? "" : "; Max-Age=0";
  return `${USER_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${lifetime}${secure}`;
}

export function cookieFrom(header: string | undefined, name: string) {
  for (const part of (header ?? "").split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0 && trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return "";
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** A new one-time sign-in link for an email address: the token to send, and the record to keep. */
export function newLoginLink(email: string, next: string, nowMs = Date.now(), name?: string) {
  const token = randomBytes(32).toString("base64url");
  const clean = cleanName(name);
  const link: LoginLink = {
    hash: hashToken(token),
    email,
    next: safeNext(next),
    expiresAt: new Date(nowMs + LOGIN_LINK_SECONDS * 1000).toISOString(),
    ...(clean ? { name: clean } : {}),
  };
  return { token, link };
}

/** Uses up a link: returns it (and the list without it), or null when the token is unknown or expired. */
export function takeLoginLink(links: LoginLink[] | undefined, token: string, nowMs = Date.now()) {
  if (!token || token.length > 100) return null;
  const hash = hashToken(token);
  const list = links ?? [];
  const found = list.find((link) => link.hash === hash);
  if (!found || Date.parse(found.expiresAt) <= nowMs) return null;
  return { link: found, links: list.filter((link) => link !== found && Date.parse(link.expiresAt) > nowMs) };
}

function nameFromEmail(email: string) {
  return email.split("@")[0].slice(0, 120) || email;
}

/** The account once its email is known to be theirs, with nothing left to ask. */
export function emailProven<T extends User>(user: T): T {
  const { emailUnverified: _unverified, confirmFirst: _first, emailCode: _code, emailCodeAskedAt: _asked, ...rest } = user;
  return rest as T;
}

/**
 * The account after the owner of its email proved it: an unproven Sign up password is dropped (whoever typed it may
 * not be this person) and earlier sign-ins end. A proven account is returned as it is.
 */
export function claimedByEmailOwner<T extends User>(user: T): T {
  if (!user.emailUnverified) return user;
  // Two-step sign-in set up by whoever typed that password goes too, or it would lock the email's owner out.
  const { passwordHash: _password, twoStep: _twoStep, twoStepPending: _pending, ...rest } = emailProven(user);
  return withNewSessionVersion(rest as T);
}

/** Finds the user for this email, or adds one. */
export function upsertEmailUser(users: User[] | undefined, email: string, nowIso = new Date().toISOString(), name?: string) {
  const list = [...(users ?? [])];
  const existing = list.find((user) => user.email === email);
  if (existing) {
    // An email link proves the email, so an account made for it on the Sign up form becomes this person's.
    const updated = { ...claimedByEmailOwner(existing), lastSignInAt: nowIso };
    return { user: updated, users: list.map((user) => (user.id === existing.id ? updated : user)), created: false };
  }
  // A name only applies to a new account; an existing one keeps its name.
  const user: User = { id: randomUUID(), name: cleanName(name) ?? nameFromEmail(email), email, createdAt: nowIso, lastSignInAt: nowIso };
  return { user, users: [...list, user], created: true };
}

export interface GithubProfile {
  id: number;
  login: string;
  name?: string | null;
  avatarUrl?: string | null;
  /** The account's verified primary email, when GitHub shares it. */
  email?: string | null;
}

/**
 * Finds the user for this GitHub account, or links it to the user with the same verified email (so someone who
 * first signed in by email gets one account), or adds a new one.
 */
export function upsertGithubUser(users: User[] | undefined, profile: GithubProfile, nowIso = new Date().toISOString()) {
  const list = [...(users ?? [])];
  const email = cleanEmail(profile.email) ?? undefined;
  const avatarUrl = profile.avatarUrl && /^https:\/\//.test(profile.avatarUrl) ? profile.avatarUrl : undefined;
  const byGithub = list.find((user) => user.githubId === profile.id);
  const byEmail = !byGithub && email ? list.find((user) => user.email === email && !user.githubId) : undefined;
  const existing = byGithub ?? byEmail;
  const fresh = {
    githubId: profile.id,
    githubLogin: profile.login,
    ...(avatarUrl ? { avatarUrl } : {}),
    lastSignInAt: nowIso,
  };
  if (existing) {
    // Joined by GitHub's verified email: an account made for that email on the Sign up form becomes this person's.
    const base = byEmail ? claimedByEmailOwner(existing) : existing;
    const updated: User = { ...base, ...fresh, ...(existing.email || !email ? {} : { email }) };
    return { user: updated, users: list.map((user) => (user.id === existing.id ? updated : user)), created: false };
  }
  const user: User = {
    id: randomUUID(),
    name: (profile.name ?? "").trim().slice(0, 120) || profile.login,
    ...(email ? { email } : {}),
    createdAt: nowIso,
    ...fresh,
  };
  return { user, users: [...list, user], created: true };
}

export interface GoogleProfile {
  /** "sub" in Google's ID token. */
  id: string;
  /** Verified by Google (unverified ones are refused before this). */
  email: string;
  /**
   * Google itself answers for this email: a gmail.com address, or one on a Google Workspace domain. For any other
   * address Google only checked it once, and it may have changed hands since.
   */
  emailOwned: boolean;
  name?: string | null;
  avatarUrl?: string | null;
}

/** Reads Google's ID token, fetched directly from Google over HTTPS (so its signature needn't be checked again). */
export function googleProfileFrom(idToken: unknown, expected: { clientId: string; nonce: string }, nowMs = Date.now()): GoogleProfile | null {
  if (typeof idToken !== "string") return null;
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!claims || typeof claims !== "object") return null;
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") return null;
  if (claims.aud !== expected.clientId || claims.nonce !== expected.nonce) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= nowMs) return null;
  const email = cleanEmail(claims.email);
  if (typeof claims.sub !== "string" || !GOOGLE_ID.test(claims.sub) || !email || claims.email_verified !== true) return null;
  return {
    id: claims.sub,
    email,
    emailOwned: email.endsWith("@gmail.com") || (typeof claims.hd === "string" && claims.hd !== ""),
    name: typeof claims.name === "string" ? claims.name : null,
    avatarUrl: typeof claims.picture === "string" ? claims.picture : null,
  };
}

/**
 * Finds the user for this Google account, or links it to the user with the same email, or adds a new one. Null when
 * the email's account can't safely be joined: Google doesn't answer for that email (see emailOwned), or the account
 * already belongs to another Google account. That person signs in the way they did before.
 */
export function upsertGoogleUser(users: User[] | undefined, profile: GoogleProfile, nowIso = new Date().toISOString()) {
  const list = [...(users ?? [])];
  const avatarUrl = profile.avatarUrl && /^https:\/\//.test(profile.avatarUrl) ? profile.avatarUrl : undefined;
  const byGoogle = list.find((user) => user.googleId === profile.id);
  const byEmail = byGoogle ? undefined : list.find((user) => user.email === profile.email);
  if (byEmail && (byEmail.googleId || !profile.emailOwned)) return null;
  const existing = byGoogle ?? byEmail;
  if (existing) {
    // Joined by an email Google answers for: an account made for it on the Sign up form becomes this person's.
    const base = byEmail ? claimedByEmailOwner(existing) : existing;
    const updated: User = { ...base, googleId: profile.id, ...(base.avatarUrl || !avatarUrl ? {} : { avatarUrl }), lastSignInAt: nowIso };
    return { user: updated, users: list.map((user) => (user.id === existing.id ? updated : user)), created: false };
  }
  const user: User = {
    id: randomUUID(),
    name: cleanName(profile.name) ?? nameFromEmail(profile.email),
    email: profile.email,
    googleId: profile.id,
    ...(avatarUrl ? { avatarUrl } : {}),
    createdAt: nowIso,
    lastSignInAt: nowIso,
  };
  return { user, users: [...list, user], created: true };
}

/** What the browser is told about the signed-in user (no ids it doesn't need). */
const PASSWORD_HASH = /^scrypt\$[\w-]{16,64}\$[\w-]{40,200}$/;
export const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

/** Why a new password won't do, or null when it's fine. */
export function passwordProblem(value: unknown): string | null {
  if (typeof value !== "string" || value.length < PASSWORD_MIN) return `Use a password of at least ${PASSWORD_MIN} characters.`;
  if (value.length > PASSWORD_MAX) return `Use a password of at most ${PASSWORD_MAX} characters.`;
  return null;
}

/**
 * "This browser signed in to this email before": a long-lived signed cookie, sent only to /api/auth. With it, a
 * person's right password still works while strangers' wrong tries have locked the email for everyone else.
 */
export const DEVICE_COOKIE = "mayfly_device";
const DEVICE_SECONDS = 180 * 24 * 60 * 60;

function deviceMac(key: Buffer, email: string, expiry: string) {
  return createHmac("sha256", key).update(`mayfly-device:${email}.${expiry}`).digest("hex");
}

export function issueDeviceToken(email: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  if (!key) return null;
  const expiry = String(Math.floor(nowMs / 1000) + DEVICE_SECONDS);
  return `${expiry}.${deviceMac(key, email, expiry)}`;
}

export function deviceKnows(value: string | null | undefined, email: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(value ?? "");
  if (!key || !match) return false;
  const expected = Buffer.from(deviceMac(key, email, match[1]));
  const given = Buffer.from(match[2]);
  return given.length === expected.length && timingSafeEqual(given, expected) && Number(match[1]) * 1000 > nowMs;
}

export function deviceCookie(value: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${DEVICE_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=${DEVICE_SECONDS}${secure}`;
}

/** A salted scrypt hash of a password, as "scrypt$salt$hash". */
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(password, salt, 64).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

/** Checked when an email has no password, so an unknown email takes as long as a wrong password (no hint either way). */
let dummyHash = "";

/** As verifyPassword, but takes the same time when there's no stored hash. */
export function verifyPasswordEvenly(password: unknown, stored: string | undefined) {
  if (!stored) {
    dummyHash ||= hashPassword(randomBytes(12).toString("hex"));
    verifyPassword(typeof password === "string" && password ? password : "x", dummyHash);
    return false;
  }
  return verifyPassword(password, stored);
}

/** True when the password matches the stored hash. */
export function verifyPassword(password: unknown, stored: string | undefined) {
  if (typeof password !== "string" || !password || password.length > PASSWORD_MAX || !stored || !PASSWORD_HASH.test(stored)) return false;
  const [, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "base64url");
  const given = scryptSync(password, salt, expected.length);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Adds an account with a password, unless the email already has one. */
export function createPasswordUser(
  users: User[] | undefined,
  input: { email: string; password: string; name?: string; confirmFirst?: boolean },
  nowIso = new Date().toISOString(),
) {
  const list = [...(users ?? [])];
  if (list.some((user) => user.email === input.email)) return { exists: true as const };
  const user: User = {
    id: randomUUID(),
    name: cleanName(input.name) ?? nameFromEmail(input.email),
    email: input.email,
    createdAt: nowIso,
    lastSignInAt: nowIso,
    passwordHash: hashPassword(input.password),
    // Nobody has shown they own this email yet (see User.emailUnverified).
    emailUnverified: true,
    ...(input.confirmFirst ? { confirmFirst: true as const } : {}),
  };
  return { exists: false as const, user, users: [...list, user] };
}

export function publicUser(user: User) {
  return {
    name: user.name,
    ...(user.email ? { email: user.email } : {}),
    ...(user.githubLogin ? { githubLogin: user.githubLogin } : {}),
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  };
}

/** GitHub sign-in settings (an OAuth app, or the GitHub App's own client id and secret). */
export function githubOAuthSettings(env: Record<string, string | undefined> = process.env) {
  const clientId = (env["GITHUB_OAUTH_CLIENT_ID"] ?? env["GITHUB_APP_CLIENT_ID"] ?? "").trim();
  const clientSecret = (env["GITHUB_OAUTH_CLIENT_SECRET"] ?? env["GITHUB_APP_CLIENT_SECRET"] ?? "").trim();
  if (!clientId || !clientSecret) return null;
  const web = (env["GITHUB_WEB_URL"] ?? "https://github.com").replace(/\/$/, "");
  const api = (env["GITHUB_API_URL"] ?? "https://api.github.com").replace(/\/$/, "");
  return { clientId, clientSecret, web, api };
}

/** Google sign-in settings (a "Web application" OAuth client from Google Cloud). The addresses only change in tests. */
export function googleOAuthSettings(env: Record<string, string | undefined> = process.env) {
  const clientId = (env["GOOGLE_OAUTH_CLIENT_ID"] ?? "").trim();
  const clientSecret = (env["GOOGLE_OAUTH_CLIENT_SECRET"] ?? "").trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    authUrl: (env["GOOGLE_AUTH_URL"] ?? "").trim() || "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: (env["GOOGLE_TOKEN_URL"] ?? "").trim() || "https://oauth2.googleapis.com/token",
  };
}

/** The signed `state` for the GitHub or Google round trip: a random nonce (also kept in a short cookie) and where to go after. */
export function oauthState(next: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  if (!key) return null;
  const nonce = randomBytes(16).toString("base64url");
  const payload = `${nonce}.${Math.floor(nowMs / 1000) + 600}.${Buffer.from(safeNext(next)).toString("base64url")}`;
  return { nonce, state: `${payload}.${mac(key, payload)}` };
}

export function readOauthState(state: string, nonce: string, nowMs = Date.now(), env: Record<string, string | undefined> = process.env) {
  const key = sessionSecret(env);
  if (!key || !state || !nonce) return null;
  const parts = state.split(".");
  if (parts.length !== 4) return null;
  const [givenNonce, expiry, nextB64, presented] = parts;
  const expected = Buffer.from(mac(key, `${givenNonce}.${expiry}.${nextB64}`));
  const given = Buffer.from(presented);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const a = Buffer.from(givenNonce);
  const b = Buffer.from(nonce);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (!/^[0-9]+$/.test(expiry) || Number(expiry) * 1000 <= nowMs) return null;
  let next = "/board";
  try {
    next = safeNext(Buffer.from(nextB64, "base64url").toString("utf8"));
  } catch {
    // Keep the default page.
  }
  return { next };
}

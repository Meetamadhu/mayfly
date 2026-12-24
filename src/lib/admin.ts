import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_COOKIE = "mayfly_admin";
/** Admin sign-in ends after 30 minutes without use; every request renews it (renewAdminSession). */
const SESSION_SECONDS = 30 * 60;

/** Read at runtime. A static process.env.MAYFLY_ADMIN_TOKEN access is inlined at build, so a restart would keep the old key. */
function configuredToken() {
  return (process.env["MAYFLY_ADMIN_TOKEN"] ?? "").trim();
}

/** Compare as fixed-length digests so neither the token's length nor its content leaks through timing. */
function sameToken(given: string, expected: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type AdminRequestView = {
  method: string;
  header(name: string): string | null;
};

function presentedToken(header: AdminRequestView["header"]) {
  const auth = header("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  if (bearer) return bearer[1].trim();
  return header("x-mayfly-admin")?.trim() ?? "";
}

/**
 * The key admin cookies are signed with. Not the token alone: it also takes MAYFLY_SESSION_SECRET and, while two-step
 * sign-in is on, its secret, so someone who only has the admin token can't work out a valid cookie offline and skip
 * the code.
 */
function sessionKey(token: string) {
  const serverSecret = (process.env["MAYFLY_SESSION_SECRET"] ?? "").trim();
  const parts = [`mayfly-session:${token}`];
  if (serverSecret) parts.push(`server:${serverSecret}`);
  if (twoStepSecret) parts.push(`two-step:${twoStepSecret}`);
  return createHash("sha256").update(parts.join("\n")).digest();
}

/** The admin's two-step secret while two-step sign-in is on (noted whenever the state is read or written), else "". */
let twoStepSecret = "";
let twoStepOn = false;

export function noteAdminTwoStep(on: boolean, secret: string | null) {
  twoStepOn = on;
  twoStepSecret = on ? (secret ?? "") : "";
}

/** Whether two-step sign-in is on, as of the last time the state was read or written. */
export function adminTwoStepOn() {
  return twoStepOn;
}

/** Whether a request carries the admin token itself (header or Bearer), rather than a cookie. */
export function presentsAdminToken(header: AdminRequestView["header"]) {
  const expected = configuredToken();
  const given = presentedToken(header);
  return Boolean(expected && given && sameToken(given, expected));
}

function cookieValue(header: AdminRequestView["header"], name: string) {
  const raw = header("cookie") ?? "";
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return "";
}

/**
 * Raised when every admin sign-in must end (signing out, turning two-step sign-in on or off). Saved in the state
 * (adminSessionVersion) and noted here whenever the state is read or written, so the check stays synchronous.
 */
let adminSessionVersion = 0;

export function noteAdminSessionVersion(value: unknown) {
  adminSessionVersion = asAdminSessionVersion(value) ?? 0;
}

export function asAdminSessionVersion(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** The next version, already in force in this process; save it in the state as adminSessionVersion. */
export function nextAdminSessionVersion(current: unknown) {
  adminSessionVersion = (asAdminSessionVersion(current) ?? 0) + 1;
  return adminSessionVersion;
}

function macFor(expiryEpoch: string, token: string) {
  const signed = adminSessionVersion > 0 ? `${expiryEpoch}.v${adminSessionVersion}` : expiryEpoch;
  return createHmac("sha256", sessionKey(token)).update(signed).digest("hex");
}

/** A fresh admin session for the browser that just signed in or raised the version itself. */
export function newAdminSession() {
  const token = configuredToken();
  return token ? issueSessionValue(token) : null;
}

function issueSessionValue(token: string, nowMs = Date.now()) {
  const expiryEpoch = String(Math.floor(nowMs / 1000) + SESSION_SECONDS);
  return `${expiryEpoch}.${macFor(expiryEpoch, token)}`;
}

export function sessionIsValid(value: string, token: string, nowMs = Date.now()) {
  const dot = value.indexOf(".");
  if (dot < 1) return false;
  const expiryEpoch = value.slice(0, dot);
  const presented = value.slice(dot + 1);
  if (!/^[0-9]+$/.test(expiryEpoch)) return false;
  const expectedMac = macFor(expiryEpoch, token);
  const a = Buffer.from(presented);
  const b = Buffer.from(expectedMac);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  return Number(expiryEpoch) * 1000 > nowMs;
}

export function originMatchesHost(header: AdminRequestView["header"]) {
  const origin = header("origin");
  if (!origin) return false;
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = (header("host") ?? "").toLowerCase();
  if (!host) return false;
  return originHost.toLowerCase() === host;
}

export function sessionCookie(value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  // Lax so a top-level click from a sandboxed preview (opaque origin) still sends the cookie
  // and lands on /admin, not the sign-in page. Non-GET admin actions still require a matching Origin.
  // Browser-session cookie: closing the browser signs the admin out (Max-Age=0 still clears it).
  const lifetime = maxAge > 0 ? "" : "; Max-Age=0";
  return `${ADMIN_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${lifetime}${secure}`;
}

export const SESSION_MAX_AGE = SESSION_SECONDS;

/**
 * Framework-free admin guard. One implementation for Express and anything else that presents headers.
 * Accepts MAYFLY_ADMIN_TOKEN as Authorization Bearer or x-mayfly-admin, or a valid mayfly_admin cookie.
 * Cookie-authenticated non-GET requests must send Origin matching Host.
 * Returns null when allowed, or a status + JSON body to send. Never echoes the token.
 */
export function checkAdmin(input: AdminRequestView): null | { status: number; body: Record<string, unknown> } {
  const expected = configuredToken();
  if (!expected) {
    return { status: 401, body: { ok: false, code: "unauthorized", error: "MAYFLY_ADMIN_TOKEN is not configured." } };
  }
  const given = presentedToken(input.header);
  if (given && sameToken(given, expected)) return null;

  const cookie = cookieValue(input.header, ADMIN_COOKIE);
  if (cookie && sessionIsValid(cookie, expected)) {
    if (input.method !== "GET" && !originMatchesHost(input.header)) {
      return { status: 403, body: { ok: false, code: "forbidden", error: "Origin does not match this host." } };
    }
    return null;
  }
  return { status: 401, body: { ok: false, code: "unauthorized", error: "Admin token required." } };
}

/** Shared delay before refusing a wrong sign-in (timing pad). */
export async function delayWrongSignIn() {
  await new Promise((resolve) => setTimeout(resolve, 500));
}

/**
 * A token as typed or pasted: spaces, line breaks and invisible characters that chat apps add around (or inside)
 * a copied token are dropped, since a real token never contains them.
 */
export function cleanToken(raw: string) {
  return raw.replace(/[\s\u200B-\u200D\u2060\uFEFF]+/g, "");
}

export function signIn(raw: string) {
  const expected = configuredToken();
  if (!expected || !cleanToken(raw)) return null;
  // Exact match first; then the same with spaces and invisible characters ignored on both sides.
  if (!sameToken(raw.trim(), expected) && !sameToken(cleanToken(raw), cleanToken(expected))) return null;
  return issueSessionValue(expected);
}

/** A fresh admin session value for a valid admin cookie that has been in use for over a minute, else null. */
export function renewAdminSession(header: AdminRequestView["header"], nowMs = Date.now()) {
  const token = configuredToken();
  const value = cookieValue(header, ADMIN_COOKIE);
  if (!token || !value || !sessionIsValid(value, token, nowMs)) return null;
  const expiry = Number(value.slice(0, value.indexOf(".")));
  if (expiry * 1000 - nowMs > (SESSION_SECONDS - 60) * 1000) return null;
  return issueSessionValue(token, nowMs);
}

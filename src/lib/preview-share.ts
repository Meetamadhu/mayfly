import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { checkAdmin } from "./admin";
import { getConfig } from "./config";
import { cookieFrom, USER_COOKIE, userIdFromSession } from "./accounts";
import { feedbackKey, feedbackKeyMatches } from "./feedback";
import { repoKey, reposOf } from "./ownership";
import { loadState } from "./store";
import { accountIdOf } from "./teams";

/**
 * Who may open a client's preview (Madhu's choice, Dec 2026): the Mayfly admin, the signed-in team of the account
 * that owns the repository, and anyone holding that preview's share link. The share link is the preview's
 * feedback link (/review/...?key=..., also on the pull request) or the preview address with ?mayfly_share=<key>.
 * Opening either leaves a cookie for that one preview, so the preview and its own files load afterwards.
 * The demo preview stays open to everyone. A visit that isn't let through never wakes the preview.
 */

const SHARE_PREFIX = "mayfly_share_";
const SHARE_DAYS = 7;
export const SHARE_PARAM = "mayfly_share";

/** True for the name of a preview share or pass cookie (kept away from preview apps, like Mayfly's other cookies). */
export function isShareCookieName(name: string) {
  return name.startsWith(SHARE_PREFIX) || name.startsWith(PASS_PREFIX);
}

/*
 * Passes. When previews are on a host name of their own (PREVIEW_HOST), Mayfly's sign-in and share cookies aren't
 * sent there. Mayfly checks who may open the preview on its own address as usual, then sends the browser to the
 * preview's address with a short-lived signed pass (?mayfly_pass=...). The preview's address turns that into a
 * cookie for that one preview, on its own host name.
 */
const PASS_PREFIX = "mayfly_pass_";
export const PASS_PARAM = "mayfly_pass";
const PASS_LINK_SECONDS = 120;
const PASS_COOKIE_SECONDS = 4 * 60 * 60;

function passKey() {
  const secret = (process.env["MAYFLY_SESSION_SECRET"] ?? process.env["MAYFLY_SECRETS_KEY"] ?? process.env["MAYFLY_ADMIN_TOKEN"] ?? "").trim();
  return secret ? createHash("sha256").update(`mayfly-preview-pass:${secret}`).digest() : null;
}

function passMac(key: Buffer, kind: string, envId: string, expiry: string) {
  return createHmac("sha256", key).update(`${kind}\n${envId}\n${expiry}`).digest("base64url");
}

function makePass(kind: "link" | "cookie", envId: string, seconds: number, nowMs: number) {
  const key = passKey();
  if (!key) return null;
  const expiry = String(Math.floor(nowMs / 1000) + seconds);
  return `${expiry}.${passMac(key, kind, envId, expiry)}`;
}

function passValid(kind: "link" | "cookie", value: string | null | undefined, envId: string, nowMs: number) {
  const key = passKey();
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!key || !match) return false;
  const expected = Buffer.from(passMac(key, kind, envId, match[1]));
  const given = Buffer.from(match[2]);
  return given.length === expected.length && timingSafeEqual(given, expected) && Number(match[1]) * 1000 > nowMs;
}

/** A pass to put on the link to the preview's own address (good for two minutes). */
export function previewPassLink(envId: string, nowMs = Date.now()) {
  return makePass("link", envId, PASS_LINK_SECONDS, nowMs);
}

export function previewPassLinkValid(value: string | null | undefined, envId: string, nowMs = Date.now()) {
  return passValid("link", value, envId, nowMs);
}

export function passCookieName(envId: string) {
  return `${PASS_PREFIX}${createHash("sha256").update(`mayfly-pass:${envId}`).digest("hex").slice(0, 16)}`;
}

/** The cookie the preview's own address keeps after a valid pass link (four hours, that preview only). */
export function previewPassCookie(envId: string, nowMs = Date.now()) {
  const value = makePass("cookie", envId, PASS_COOKIE_SECONDS, nowMs);
  if (!value) return null;
  // The preview also opens inside Mayfly's viewer, a frame from another site: there the cookie must be allowed in
  // a frame (SameSite=None) and is kept for that pairing only (Partitioned). Both need https.
  const site = process.env.NODE_ENV === "production" ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  return `${passCookieName(envId)}=${value}; HttpOnly; ${site}; Path=/; Max-Age=${PASS_COOKIE_SECONDS}`;
}

export function hasPreviewPass(headers: Headers, envId: string, nowMs = Date.now()) {
  return passValid("cookie", cookieFrom(headerOf(headers)("cookie") ?? undefined, passCookieName(envId)), envId, nowMs);
}

/** The cookie name for one preview. Short, and says nothing about which preview it is. */
export function shareCookieName(envId: string) {
  return `${SHARE_PREFIX}${createHash("sha256").update(`mayfly-share:${envId}`).digest("hex").slice(0, 16)}`;
}

export function shareCookie(envId: string, key: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${shareCookieName(envId)}=${key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SHARE_DAYS * 24 * 60 * 60}${secure}`;
}

/** The share link for a preview at Mayfly's address, or null when share links are off (no admin token). */
export function shareLink(base: string, env: { id: string; repository: string; prNumber: number }) {
  const key = feedbackKey(env.id);
  if (!key) return null;
  const [owner, name] = env.repository.split("/");
  return `${base.replace(/\/$/, "")}/p/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${env.prNumber}/?${SHARE_PARAM}=${key}`;
}

type Headers = Record<string, string | string[] | undefined>;

function headerOf(headers: Headers) {
  return (name: string): string | null => {
    const value = headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

/** True when the request carries this preview's share cookie. */
export function hasShareCookie(headers: Headers, envId: string) {
  const value = cookieFrom(headerOf(headers)("cookie") ?? undefined, shareCookieName(envId));
  return Boolean(value) && feedbackKeyMatches(envId, value);
}

/** True when the signed-in client's account (or their team's) owns this repository. */
export async function ownsRepository(headers: Headers, repository: string) {
  const userId = userIdFromSession(cookieFrom(headerOf(headers)("cookie") ?? undefined, USER_COOKIE));
  if (!userId) return false;
  const state = await loadState();
  if (!state.users?.some((user) => user.id === userId)) return false;
  const wanted = repoKey(repository);
  for (const owned of reposOf(state.repoOwners, accountIdOf(state.users, userId))) if (repoKey(owned) === wanted) return true;
  return false;
}

/**
 * Whether this request may see details of a preview (its title, branch, commit and state) on Mayfly's own pages.
 * The same people who may open it; everyone else gets what the preview's address already says.
 */
export async function maySeePreview(headers: Headers, env: { id: string; repository: string; prNumber: number }) {
  const demo = getConfig().demo;
  const isDemo = Boolean(demo) && env.repository === demo!.repository && env.prNumber === demo!.prNumber;
  return mayOpenPreview(headers, { envId: env.id, demo: isDemo }, env.repository);
}

/** Whether this request may open the preview. */
export async function mayOpenPreview(headers: Headers, target: { envId: string; demo: boolean }, repository: string) {
  if (target.demo) return true;
  if (checkAdmin({ method: "GET", header: headerOf(headers) }) === null) return true;
  if (hasShareCookie(headers, target.envId)) return true;
  return ownsRepository(headers, repository);
}

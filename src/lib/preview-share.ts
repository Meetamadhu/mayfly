import { createHash } from "node:crypto";
import { checkAdmin } from "./admin";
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

/** True for the name of a preview share cookie (kept away from preview apps, like Mayfly's other cookies). */
export function isShareCookieName(name: string) {
  return name.startsWith(SHARE_PREFIX);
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

/** Whether this request may open the preview. */
export async function mayOpenPreview(headers: Headers, target: { envId: string; demo: boolean }, repository: string) {
  if (target.demo) return true;
  if (checkAdmin({ method: "GET", header: headerOf(headers) }) === null) return true;
  if (hasShareCookie(headers, target.envId)) return true;
  return ownsRepository(headers, repository);
}

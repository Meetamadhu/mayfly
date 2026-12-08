import { repoKey } from "./ownership";

/**
 * A client asking for a repository to be connected to their account. The Mayfly admin approves it (the repository
 * then belongs to the account) or declines it; either way the request is removed and the account's activity log
 * records what happened. Only pending requests are kept.
 */
export interface RepoRequest {
  id: string;
  /** Lower-case owner/name. */
  repository: string;
  /** The client account (team owner's user id) the repository would belong to. */
  accountId: string;
  /** Who asked: the owner or a team admin. */
  requestedBy: string;
  at: string;
  /** Optional words for the admin, e.g. "staging branch is main". */
  note?: string;
}

const REPO = /^[\w.-]+\/[\w.-]+$/;
const ID = /^rr_[A-Za-z0-9]{8,40}$/;
const ACCOUNT = /^[\w-]{1,64}$/;
export const MAX_PENDING_PER_ACCOUNT = 10;
const MAX_REQUESTS = 1000;
const NOTE_MAX = 300;

export function asRepoRequests(value: unknown): RepoRequest[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: RepoRequest[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== "string" || !ID.test(raw.id)) continue;
    if (typeof raw.repository !== "string" || !REPO.test(raw.repository)) continue;
    if (typeof raw.accountId !== "string" || !ACCOUNT.test(raw.accountId)) continue;
    if (typeof raw.requestedBy !== "string" || !ACCOUNT.test(raw.requestedBy)) continue;
    if (typeof raw.at !== "string" || !Number.isFinite(Date.parse(raw.at))) continue;
    out.push({
      id: raw.id,
      repository: repoKey(raw.repository),
      accountId: raw.accountId,
      requestedBy: raw.requestedBy,
      at: raw.at,
      ...(typeof raw.note === "string" && raw.note.trim() ? { note: raw.note.trim().slice(0, NOTE_MAX) } : {}),
    });
  }
  return out.slice(-MAX_REQUESTS);
}

/**
 * "owner/name" from what a client typed: a bare owner/name, or a GitHub URL (https://github.com/owner/name,
 * with or without .git or a trailing path). Null when it isn't one.
 */
export function parseRepository(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let text = input.trim();
  const url = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
  if (url) text = `${url[1]}/${url[2]}`;
  text = text.replace(/\.git$/i, "");
  if (!REPO.test(text) || text.length > 140) return null;
  return repoKey(text);
}

export function cleanNote(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined;
  const note = input.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  return note || undefined;
}

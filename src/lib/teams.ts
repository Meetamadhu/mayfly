import { createHash, randomBytes } from "node:crypto";
import { cleanEmail, type User } from "./accounts";

/**
 * Teams: a client's account is a team they own. The owner invites people by email; Mayfly makes an invite link the
 * owner sends themselves (WhatsApp, Slack, email), so no mail server is needed. Someone who joins becomes a member:
 * `user.teamOwnerId` points at the owner, and everything account-scoped (previews, plan, credit) uses the owner's
 * account. Only the owner sees billing and pays.
 *
 * Invites live in the saved state (`teamInvites`), stored only as a hash of the token, and last 7 days.
 */

export const TEAM_INVITE_SECONDS = 7 * 24 * 60 * 60;
const MAX_INVITES = 1000;

export interface TeamInvite {
  /** sha256 of the token in the link; its first 12 characters are the invite's id in the UI. */
  hash: string;
  ownerId: string;
  email: string;
  createdAt: string;
  expiresAt: string;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function iso(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

export function asTeamInvites(value: unknown, now = Date.now()): TeamInvite[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const invites: TeamInvite[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const email = cleanEmail(r.email);
    const createdAt = iso(r.createdAt);
    const expiresAt = iso(r.expiresAt);
    if (typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash)) continue;
    if (typeof r.ownerId !== "string" || !/^[\w-]{1,64}$/.test(r.ownerId)) continue;
    if (!email || !createdAt || !expiresAt || Date.parse(expiresAt) <= now) continue;
    invites.push({ hash: r.hash, ownerId: r.ownerId, email, createdAt, expiresAt });
  }
  return invites.slice(-MAX_INVITES);
}

/** The account a user's previews and billing belong to: their team owner's, or their own. */
export function accountIdOf(users: User[] | undefined, userId: string): string {
  const user = users?.find((item) => item.id === userId);
  const owner = user?.teamOwnerId;
  if (owner && owner !== userId && users?.some((item) => item.id === owner && !item.teamOwnerId)) return owner;
  return userId;
}

/** True when this user is a member of someone else's team. */
export function isTeamMember(users: User[] | undefined, userId: string) {
  return accountIdOf(users, userId) !== userId;
}

export function teamMembers(users: User[] | undefined, ownerId: string) {
  return (users ?? []).filter((user) => user.teamOwnerId === ownerId && user.id !== ownerId);
}

export function newTeamInvite(ownerId: string, email: string, nowMs = Date.now()) {
  const token = randomBytes(24).toString("base64url");
  const invite: TeamInvite = {
    hash: hashToken(token),
    ownerId,
    email,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + TEAM_INVITE_SECONDS * 1000).toISOString(),
  };
  return { token, invite };
}

/** The invite for a token, if it is known and not expired. */
export function findTeamInvite(invites: TeamInvite[] | undefined, token: unknown, nowMs = Date.now()) {
  if (typeof token !== "string" || !token || token.length > 100) return null;
  const hash = hashToken(token);
  const found = (invites ?? []).find((invite) => invite.hash === hash);
  if (!found || Date.parse(found.expiresAt) <= nowMs) return null;
  return found;
}

export function inviteId(invite: TeamInvite) {
  return invite.hash.slice(0, 12);
}

import type { State } from "./store";

/**
 * The account activity log: who invited whom, changed a role, added credit or changed the plan, per client account.
 * Owners and team admins read their own account's entries on Team; the Mayfly admin reads every account's in Admin.
 * Entries are only ever appended by the routes that make the change, inside the same `exclusive` block, so the log
 * never claims something happened that was not saved.
 */

export type AccountLogKind =
  | "invite_made"
  | "invite_cancelled"
  | "member_joined"
  | "member_removed"
  | "member_left"
  | "role_changed"
  | "credit_added"
  | "credit_refunded"
  | "plan_changed"
  | "warning_changed"
  | "password_changed"
  | "reset_link_made"
  | "account_paused"
  | "account_resumed"
  | "account_deleted"
  | "profile_changed"
  | "limit_changed"
  | "repo_requested"
  | "repo_request_cancelled"
  | "repo_added"
  | "repo_request_declined"
  | "chat_alerts_changed"
  | "vars_changed"
  | "database_changed"
  | "domain_added"
  | "domain_verified"
  | "domain_removed"
  | "promo_used"
  | "two_step_on"
  | "two_step_off"
  | "two_step_codes"
  | "two_step_recovery_used"
  | "two_step_reset"
  | "sleep_changed";

export const ACCOUNT_LOG_KINDS: AccountLogKind[] = [
  "invite_made",
  "invite_cancelled",
  "member_joined",
  "member_removed",
  "member_left",
  "role_changed",
  "credit_added",
  "credit_refunded",
  "plan_changed",
  "warning_changed",
  "password_changed",
  "reset_link_made",
  "account_paused",
  "account_resumed",
  "account_deleted",
  "profile_changed",
  "limit_changed",
  "repo_requested",
  "repo_request_cancelled",
  "repo_added",
  "repo_request_declined",
  "chat_alerts_changed",
  "vars_changed",
  "database_changed",
  "domain_added",
  "domain_verified",
  "domain_removed",
  "promo_used",
  "two_step_on",
  "two_step_off",
  "two_step_codes",
  "two_step_recovery_used",
  "two_step_reset",
  "sleep_changed",
];

export interface AccountLogEntry {
  at: string;
  /** The client account (team owner's user id) the change belongs to. */
  accountId: string;
  /** Who did it: a user id, or null when Mayfly or the admin did it. */
  actorId: string | null;
  /** The actor's name when the entry was written, so the log still reads after they leave. */
  actorName?: string;
  kind: AccountLogKind;
  /** A short human sentence, e.g. "Invited Asha as member" or "₹1,000 credit added". */
  detail: string;
}

/** Keep the log from growing without bound. */
export const ACCOUNT_LOG_MAX = 2000;
const DETAIL_MAX = 200;

export function asAccountLog(value: unknown): AccountLogEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: AccountLogEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.at !== "string" || !Number.isFinite(Date.parse(raw.at))) continue;
    if (typeof raw.accountId !== "string" || !raw.accountId) continue;
    if (typeof raw.kind !== "string" || !ACCOUNT_LOG_KINDS.includes(raw.kind as AccountLogKind)) continue;
    if (typeof raw.detail !== "string") continue;
    const actorId = typeof raw.actorId === "string" && raw.actorId ? raw.actorId : null;
    entries.push({
      at: raw.at,
      accountId: raw.accountId,
      actorId,
      ...(typeof raw.actorName === "string" && raw.actorName ? { actorName: raw.actorName.slice(0, 120) } : {}),
      kind: raw.kind as AccountLogKind,
      detail: raw.detail.slice(0, DETAIL_MAX),
    });
  }
  return entries.slice(-ACCOUNT_LOG_MAX);
}

function nameOf(state: State, userId: string | null) {
  if (!userId) return undefined;
  const user = (state.users ?? []).find((u) => u.id === userId);
  return user?.name || user?.email || undefined;
}

/** Append one entry to the state (call before saveState, inside the same exclusive block). */
export function logAccount(
  state: State,
  entry: { accountId: string; actorId: string | null; kind: AccountLogKind; detail: string; at?: string },
) {
  const actorName = nameOf(state, entry.actorId);
  const next: AccountLogEntry = {
    at: entry.at ?? new Date().toISOString(),
    accountId: entry.accountId,
    actorId: entry.actorId,
    ...(actorName ? { actorName } : {}),
    kind: entry.kind,
    detail: entry.detail.slice(0, DETAIL_MAX),
  };
  const log = [...(state.accountLog ?? []), next];
  state.accountLog = log.length > ACCOUNT_LOG_MAX ? log.slice(-ACCOUNT_LOG_MAX) : log;
}

/** One account's entries, newest first. */
export function accountLogFor(state: State, accountId: string, limit = 200): AccountLogEntry[] {
  return (state.accountLog ?? [])
    .filter((e) => e.accountId === accountId)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

/** Every entry, newest first, with the account's name for the admin view. */
export function accountLogAll(state: State, limit = 500) {
  const users = state.users ?? [];
  return [...(state.accountLog ?? [])]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit)
    .map((e) => {
      const owner = users.find((u) => u.id === e.accountId);
      return { ...e, accountName: owner?.name || owner?.email || e.accountId };
    });
}

export function rupees(amount: number) {
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

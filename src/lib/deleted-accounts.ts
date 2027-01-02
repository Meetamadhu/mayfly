import type { AccountLogEntry } from "./account-log";

/**
 * Who was deleted, when, by whom and why, for Admin → Accounts → Deleted. It outlives the account, so it holds as little
 * as answers that: a name, an email with most of it hidden, and the reason. Entries go after a year.
 * (A client who paid is also kept with their payments, for revenue and GST: see AccountLedger.removed.)
 */
export type DeletedAccount = {
  id: string;
  name: string;
  /** "a•••@example.com" */
  email?: string;
  kind: "client" | "member";
  plan: string;
  paid: boolean;
  createdAt: string;
  deletedAt: string;
  by: "admin" | "self";
  reason?: string;
};

export const MAX_REASON = 300;
const KEPT_MS = 365 * 86_400_000;
const MAX_KEPT = 1000;

export function hiddenEmail(email: string) {
  const at = email.lastIndexOf("@");
  return at > 0 ? `${email[0]}•••${email.slice(at)}` : undefined;
}

/** One line, as typed by the admin or the person leaving. */
export function cleanReason(value: unknown) {
  if (typeof value !== "string") return undefined;
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_REASON) || undefined;
}

const isDate = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));

export function asDeletedAccounts(value: unknown, nowMs = Date.now()): DeletedAccount[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list: DeletedAccount[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !/^[\w-]{1,64}$/.test(r.id) || typeof r.name !== "string" || !isDate(r.createdAt) || !isDate(r.deletedAt)) continue;
    if (nowMs - Date.parse(r.deletedAt) > KEPT_MS) continue;
    const reason = cleanReason(r.reason);
    list.push({
      id: r.id,
      name: r.name.slice(0, 120),
      ...(typeof r.email === "string" && r.email.includes("•••@") ? { email: r.email.slice(0, 260) } : {}),
      kind: r.kind === "member" ? "member" : "client",
      plan: typeof r.plan === "string" ? r.plan.slice(0, 40) : "",
      paid: r.paid === true,
      createdAt: r.createdAt,
      deletedAt: r.deletedAt,
      by: r.by === "self" ? "self" : "admin",
      ...(reason ? { reason } : {}),
    });
  }
  return list.slice(0, MAX_KEPT);
}

export type DeletedRow = Partial<DeletedAccount> & Pick<DeletedAccount, "name" | "deletedAt" | "by">;

/** Newest first. Accounts deleted before this list existed come from the activity log, which knows who and when. */
export function deletedRows(kept: DeletedAccount[] = [], log: AccountLogEntry[] = []): DeletedRow[] {
  const known = kept.map((item) => Date.parse(item.deletedAt));
  const older = log
    .filter((entry) => entry.kind === "account_deleted" && !known.some((at) => Math.abs(at - Date.parse(entry.at)) < 5_000))
    .map((entry): DeletedRow => ({ name: nameIn(entry.detail) ?? "An account", deletedAt: entry.at, by: entry.actorId ? "self" : "admin" }));
  return [...kept, ...older].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

/** The name in the log's own sentences (see where removeAccount is called). */
function nameIn(detail: string) {
  const match = /^Mayfly deleted this account \((.+)\)$/.exec(detail) ?? /^Mayfly deleted (.+)'s account$/.exec(detail) ?? /^(.+) deleted their (?:own )?account\b/.exec(detail);
  return match?.[1];
}

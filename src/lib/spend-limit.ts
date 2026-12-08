import { MAX_TOP_UP } from "./billing";
import { ledgerFor, ledgerOf, usageOf, type AccountLedger } from "./ledger";
import { repoKey } from "./ownership";
import { currentPlan, formatRupees, monthHours, nextMonthStart, STANDARD_RATE } from "./plans";
import type { State } from "./store";

/**
 * A client's monthly spending limit (Pay as you go accounts). Once this month's awake time costs the limit, the
 * account's previews are put to sleep, visits don't wake them, and new ones don't start, until next month or until
 * the limit is raised. The client sets it on Billing; the Mayfly admin can set it in Admin → Accounts.
 */

/** Whole rupees; 0 or missing means no limit. */
export function limitOf(ledger: AccountLedger): number {
  return typeof ledger.monthLimit === "number" && ledger.monthLimit > 0 ? ledger.monthLimit : 0;
}

export function monthLimitProblem(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return "Enter the limit in whole rupees (0 for no limit).";
  if (value < 0) return "The limit can't be negative.";
  if (value > MAX_TOP_UP * 10) return `Keep the limit at or below ₹${(MAX_TOP_UP * 10).toLocaleString("en-IN")}.`;
  return null;
}

/** What this month's awake time has cost the account so far, in rupees. */
export function monthSpendOf(state: State, id: string, now = Date.now()) {
  return Math.round(monthHours(usageOf(state, id), now).standardHours * STANDARD_RATE * 100) / 100;
}

export type LimitStatus = { limit: number; spend: number; reached: boolean; resumesOn: string };

/** The account's limit and spend, or null when it has no limit or isn't on a billed plan. */
export function limitStatus(state: State, id: string, now = Date.now()): LimitStatus | null {
  const ledger = ledgerOf(state, id);
  const limit = limitOf(ledger);
  if (!limit || !currentPlan(ledger.plan).billed) return null;
  const spend = monthSpendOf(state, id, now);
  return { limit, spend, reached: spend >= limit, resumesOn: nextMonthStart(now).toISOString().slice(0, 10) };
}

export function limitMessage(status: LimitStatus) {
  const day = new Date(`${status.resumesOn}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `This account reached its monthly spending limit of ${formatRupees(status.limit)}, so its previews are asleep until ${day}. The account owner can raise the limit on Billing.`;
}

// Repositories whose account is over its limit, kept in memory for the preview proxy (set on every reaper tick and
// whenever a limit changes), like the server-wide budget pause.
const holder = globalThis as unknown as { __mayflyLimited?: Map<string, LimitStatus> };

export function refreshLimitedRepos(state: State, now = Date.now()) {
  const limited = new Map<string, LimitStatus>();
  const checked = new Map<string, LimitStatus | null>();
  for (const [repository, owner] of Object.entries(state.repoOwners ?? {})) {
    const id = ledgerFor(state, repository);
    if (!id || owner !== id) continue;
    if (!checked.has(id)) checked.set(id, limitStatus(state, id, now));
    const status = checked.get(id);
    if (status?.reached) limited.set(repoKey(repository), status);
  }
  holder.__mayflyLimited = limited;
  return limited;
}

/** The limit status when this repository's account is over its monthly limit, else null. */
export function repoOverLimit(repository: string): LimitStatus | null {
  return holder.__mayflyLimited?.get(repoKey(repository)) ?? null;
}

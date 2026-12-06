import { asBilling, type Billing, type BillingOrder } from "./billing";
import { repoKey, usageWhere } from "./ownership";
import { asStoredPlan, type StoredPlan } from "./plans";
import type { State } from "./store";
import type { Environment, UsageMonth } from "./types";

/**
 * Plan and prepaid credit for each account (user accounts, step 3).
 *
 * Every repository is billed to one "ledger": the account that owns it, or, for repositories nobody owns, the
 * server's own ledger (`state.plan` and `state.billing`, which admins manage as before). `null` names the server's
 * ledger throughout.
 */
export type AccountLedger = { plan?: StoredPlan; billing?: Billing };
export type Accounts = Record<string, AccountLedger>;
export type LedgerId = string | null;

export function asAccounts(value: unknown): Accounts | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Accounts = {};
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[\w-]{1,64}$/.test(id) || !raw || typeof raw !== "object") continue;
    const plan = asStoredPlan((raw as AccountLedger).plan);
    const billing = asBilling((raw as AccountLedger).billing);
    out[id] = { ...(plan ? { plan } : {}), ...(billing ? { billing } : {}) };
  }
  return out;
}

/** The account a repository is billed to, or null for the server's ledger. Only real accounts count. */
export function ledgerFor(state: Pick<State, "repoOwners" | "users">, repository: string): LedgerId {
  const owner = state.repoOwners?.[repoKey(repository)];
  if (!owner || owner.startsWith("gh:")) return null;
  return state.users?.some((user) => user.id === owner) ? owner : null;
}

/** A new account starts on the free Sandbox (the server's own ledger keeps the site-wide default). */
const NEW_ACCOUNT_PLAN: StoredPlan = { id: "sandbox", since: "1970-01-01T00:00:00.000Z", demo: true };

/** When the plan was chosen, or null when nobody chose it (a new account's Sandbox). */
export function chosenSince(plan: StoredPlan | undefined): string | null {
  if (!plan || plan === NEW_ACCOUNT_PLAN) return null;
  return plan.since;
}

export function ledgerOf(state: State, id: LedgerId): AccountLedger {
  if (id === null) return { plan: state.plan, billing: state.billing };
  const ledger = state.accounts?.[id] ?? {};
  return { ...ledger, plan: ledger.plan ?? NEW_ACCOUNT_PLAN };
}

/** Writes a ledger back. Only the fields given change. */
export function setLedger(state: State, id: LedgerId, change: AccountLedger) {
  if (id === null) {
    if ("plan" in change) state.plan = change.plan;
    if ("billing" in change) state.billing = change.billing;
    return;
  }
  const accounts = { ...(state.accounts ?? {}) };
  accounts[id] = { ...(accounts[id] ?? {}), ...change };
  state.accounts = accounts;
}

/** The previews billed to a ledger. */
export function environmentsOf(state: State, id: LedgerId): Environment[] {
  return state.environments.filter((env) => ledgerFor(state, env.repository) === id);
}

/** The month's usage billed to a ledger. The server's ledger keeps its old totals until an account owns something. */
export function usageOf(state: State, id: LedgerId): UsageMonth | undefined {
  if (!state.usage) return undefined;
  const owned = Object.values(state.repoOwners ?? {}).some((owner) => !owner.startsWith("gh:"));
  if (id === null && !owned) return state.usage;
  return usageWhere(state.usage, (repository) => ledgerFor(state, repository) === id);
}

/** Every ledger with billing, the server's first. */
export function allLedgers(state: State): { id: LedgerId; billing: Billing | undefined }[] {
  return [{ id: null, billing: state.billing }, ...Object.entries(state.accounts ?? {}).map(([id, ledger]) => ({ id, billing: ledger.billing }))];
}

/** The ledger that started a Razorpay order. */
export function ledgerWithOrder(state: State, orderId: string): { id: LedgerId; order: BillingOrder } | null {
  for (const { id, billing } of allLedgers(state)) {
    const order = billing?.orders.find((o) => o.id === orderId);
    if (order) return { id, order };
  }
  return null;
}

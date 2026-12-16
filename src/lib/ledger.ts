import { asBilling, type Billing, type BillingOrder } from "./billing";
import { repoKey, usageWhere } from "./ownership";
import { asStoredPlan, DEFAULT_PLAN, type StoredPlan } from "./plans";
import { asInvoiceTo, type InvoiceTo } from "./invoices";
import { asChatHooks, type ChatHooks } from "./chat-alerts";
import { asSleepSchedule, type SleepSchedule } from "./sleep-schedule";
import type { State } from "./store";
import type { Environment, UsageMonth } from "./types";

/**
 * Plan and prepaid credit for each account (user accounts, step 3).
 *
 * Every repository is billed to one "ledger": the account that owns it, or, for repositories nobody owns, the
 * server's own ledger (`state.plan` and `state.billing`, which admins manage as before). `null` names the server's
 * ledger throughout.
 */
export type AccountLedger = {
  plan?: StoredPlan;
  billing?: Billing;
  invoiceTo?: InvoiceTo;
  /** Monthly spending limit in whole rupees (see spend-limit.ts); missing means none. */
  monthLimit?: number;
  /** Set when the admin deleted this client; the ledger stays for payment records and GST invoices. */
  removed?: { name: string; email?: string; at: string };
  /** Discord / Slack webhook links for this client's chat alerts (chat-alerts.ts). Owner-only, never shown in full. */
  chat?: ChatHooks;
  /** The welcome checklist (welcome.ts): when the owner hid it, and when the first preview was seen (kept ticked). */
  welcome?: WelcomeState;
  /** Quiet hours when this client's previews stay asleep (sleep-schedule.ts). */
  sleep?: SleepSchedule;
};
export type WelcomeState = { hiddenAt?: string; previewAt?: string };
export type Accounts = Record<string, AccountLedger>;
export type LedgerId = string | null;

export function asAccounts(value: unknown): Accounts | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Accounts = {};
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[\w-]{1,64}$/.test(id) || !raw || typeof raw !== "object") continue;
    const plan = asStoredPlan((raw as AccountLedger).plan);
    const billing = asBilling((raw as AccountLedger).billing);
    const invoiceTo = asInvoiceTo((raw as AccountLedger).invoiceTo);
    const limit = (raw as AccountLedger).monthLimit;
    const monthLimit = typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? limit : undefined;
    const removed = asRemoved((raw as AccountLedger).removed);
    const chat = asChatHooks((raw as AccountLedger).chat);
    const welcome = asWelcome((raw as AccountLedger).welcome);
    const sleep = asSleepSchedule((raw as AccountLedger).sleep);
    out[id] = {
      ...(plan ? { plan } : {}),
      ...(billing ? { billing } : {}),
      ...(invoiceTo ? { invoiceTo } : {}),
      ...(monthLimit ? { monthLimit } : {}),
      ...(removed ? { removed } : {}),
      ...(chat ? { chat } : {}),
      ...(welcome ? { welcome } : {}),
      ...(sleep ? { sleep } : {}),
    };
  }
  return out;
}

function asWelcome(value: unknown): WelcomeState | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const iso = (v: unknown) => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : undefined);
  const hiddenAt = iso(raw.hiddenAt);
  const previewAt = iso(raw.previewAt);
  if (!hiddenAt && !previewAt) return undefined;
  return { ...(hiddenAt ? { hiddenAt } : {}), ...(previewAt ? { previewAt } : {}) };
}

function asRemoved(value: unknown): AccountLedger["removed"] {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as { name?: unknown; email?: unknown; at?: unknown };
  if (typeof raw.name !== "string" || !raw.name.trim() || typeof raw.at !== "string" || !Number.isFinite(Date.parse(raw.at))) return undefined;
  return {
    name: raw.name.trim().slice(0, 120),
    ...(typeof raw.email === "string" && raw.email.length <= 254 ? { email: raw.email } : {}),
    at: raw.at,
  };
}

/** The name to show for a deleted client's payments and invoices. */
export function removedName(state: Pick<State, "accounts">, id: string | null) {
  const removed = id ? state.accounts?.[id]?.removed : undefined;
  return removed ? `${removed.name} (deleted)` : "Removed account";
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

export type MoveServerResult =
  | { ok: true; plan: string | null; credit: number; payments: number; repositories: string[] }
  | { ok: false; code: "no_user" | "account_has_billing"; error: string };

/**
 * Hands the server's own plan, credit and payments (state.plan / state.billing) to one account, for the owner who
 * used Mayfly before accounts existed. With `repositories`, every repository that has previews and nobody owns
 * goes to that account too (except those in `keep`, such as the demo's), so its previews keep using the same credit. Refused when the account already has
 * credit or payments of its own, so nothing is merged or lost. Changes `state` in place.
 */
export function moveServerLedger(state: State, userId: string, options: { repositories: boolean; keep?: string[] }): MoveServerResult {
  if (!state.users?.some((user) => user.id === userId)) return { ok: false, code: "no_user", error: "No account with that id." };
  const existing = state.accounts?.[userId]?.billing;
  if (existing && (existing.credited !== 0 || existing.spent !== 0 || existing.orders.length > 0)) {
    return {
      ok: false,
      code: "account_has_billing",
      error: "That account already has its own credit or payments. Pick an account that has none, so nothing gets mixed up.",
    };
  }
  // With no plan chosen the server was on the site-wide default; the account keeps that rather than Sandbox.
  const plan = state.plan ?? { id: DEFAULT_PLAN, since: new Date().toISOString(), demo: true };
  const billing = state.billing;
  setLedger(state, userId, { plan, billing });
  // The server's ledger starts over: the site-wide default plan and no credit.
  state.plan = undefined;
  state.billing = undefined;

  const repositories: string[] = [];
  if (options.repositories) {
    const owners = { ...(state.repoOwners ?? {}) };
    for (const env of state.environments) {
      const key = repoKey(env.repository);
      if (owners[key] || repositories.includes(key) || options.keep?.some((repo) => repoKey(repo) === key)) continue;
      owners[key] = userId;
      repositories.push(key);
    }
    state.repoOwners = owners;
  }
  return {
    ok: true,
    plan: plan.id,
    credit: billing ? Math.round((billing.credited - billing.spent) * 100) / 100 : 0,
    payments: billing?.orders.filter((order) => order.status === "paid").length ?? 0,
    repositories: repositories.sort(),
  };
}

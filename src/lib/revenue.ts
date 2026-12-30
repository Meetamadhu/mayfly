import { keptOf, type BillingOrder } from "./billing";
import { allLedgers, ledgerOf, removedName } from "./ledger";
import { PLANS, DEFAULT_PLAN } from "./plans";
import type { State } from "./store";

/**
 * Revenue for the admin: money taken through Razorpay (paid orders on every ledger), how much of that prepaid
 * credit has been used, active clients and the top spenders. Live payments only, unless test payments are asked for.
 * Refunded money is left out everywhere, and a payment refunded in full does not count as a payment.
 */
export type RevenueMonth = { month: string; amount: number; payments: number };
export type Spender = {
  id: string | null;
  name: string;
  email?: string;
  paid: number;
  payments: number;
  creditLeft: number;
  plan: string;
  lastPaidAt?: string;
};
export type Revenue = {
  includeTest: boolean;
  /** Rupees taken in total, this month and last month. */
  total: number;
  thisMonth: number;
  lastMonth: number;
  payments: number;
  /** Rupees given back to clients (not in any of the totals above). */
  refunded: number;
  /** Prepaid credit used for awake time, and still unused (owed as service). */
  creditUsed: number;
  creditUnused: number;
  /** Accounts that have paid at least once. */
  payingClients: number;
  /** Accounts (team owners) signed in, or with a team member signed in, within the last 30 days. */
  activeClients: number;
  /** Accounts in all, team members not counted. */
  clients: number;
  /** Test payments left out of the totals (so the admin knows they exist). */
  testPayments: number;
  testAmount: number;
  /** The last six months, oldest first. */
  months: RevenueMonth[];
  /** Highest paid first, at most ten. */
  topSpenders: Spender[];
};

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function monthKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function paidAt(order: BillingOrder) {
  return order.paidAt ?? order.createdAt;
}

export function revenueOf(state: State, options: { includeTest?: boolean; nowMs?: number } = {}): Revenue {
  const includeTest = Boolean(options.includeTest);
  const now = new Date(options.nowMs ?? Date.now());
  const thisKey = monthKey(now);
  const lastKey = monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const monthKeys = Array.from({ length: 6 }, (_, i) => monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1))));
  const months = new Map(monthKeys.map((key) => [key, { month: key, amount: 0, payments: 0 }]));
  const users = state.users ?? [];
  const members = new Set(users.filter((user) => user.teamOwnerId).map((user) => user.id));

  let total = 0;
  let thisMonth = 0;
  let lastMonth = 0;
  let payments = 0;
  let refunded = 0;
  let creditUsed = 0;
  let creditUnused = 0;
  let testPayments = 0;
  let testAmount = 0;
  const spenders: Spender[] = [];

  for (const { id, billing } of allLedgers(state)) {
    if (!billing) continue;
    const paid = billing.orders.filter((order) => order.status === "paid");
    let ledgerPaid = 0;
    let ledgerPayments = 0;
    let lastPaid: string | undefined;
    for (const order of paid) {
      if (order.mode === "test") {
        testPayments += 1;
        testAmount += order.amount;
        if (!includeTest) continue;
      }
      const amount = keptOf(order);
      refunded += order.amount - amount;
      if (amount <= 0) continue;
      ledgerPaid += amount;
      ledgerPayments += 1;
      const at = paidAt(order);
      if (!lastPaid || at > lastPaid) lastPaid = at;
      const key = at.slice(0, 7);
      if (key === thisKey) thisMonth += amount;
      if (key === lastKey) lastMonth += amount;
      const bucket = months.get(key);
      if (bucket) {
        bucket.amount += amount;
        bucket.payments += 1;
      }
    }
    total += ledgerPaid;
    payments += ledgerPayments;
    creditUsed += billing.spent;
    creditUnused += Math.max(0, billing.credited - billing.spent);
    if (ledgerPayments > 0) {
      const user = id ? users.find((item) => item.id === id) : undefined;
      const ledger = ledgerOf(state, id);
      const planId = ledger.plan?.id ?? DEFAULT_PLAN;
      spenders.push({
        id,
        name: id === null ? "This server (no account)" : (user?.name ?? removedName(state, id)),
        ...(user?.email ? { email: user.email } : {}),
        paid: round2(ledgerPaid),
        payments: ledgerPayments,
        creditLeft: round2(billing.credited - billing.spent),
        plan: PLANS[planId]?.name ?? planId,
        ...(lastPaid ? { lastPaidAt: lastPaid } : {}),
      });
    }
  }

  const monthAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const owners = users.filter((user) => !members.has(user.id));
  const activeIds = new Set<string>();
  for (const user of users) {
    const seen = user.lastSignInAt ? Date.parse(user.lastSignInAt) : NaN;
    if (Number.isFinite(seen) && seen >= monthAgo) activeIds.add(user.teamOwnerId && !members.has(user.teamOwnerId) ? user.teamOwnerId : user.id);
  }

  return {
    includeTest,
    total: round2(total),
    thisMonth: round2(thisMonth),
    lastMonth: round2(lastMonth),
    payments,
    refunded: round2(refunded),
    creditUsed: round2(creditUsed),
    creditUnused: round2(creditUnused),
    payingClients: spenders.filter((spender) => spender.id !== null).length,
    activeClients: owners.filter((user) => activeIds.has(user.id)).length,
    clients: owners.length,
    testPayments,
    testAmount: round2(testAmount),
    months: [...months.values()].map((month) => ({ ...month, amount: round2(month.amount) })),
    topSpenders: spenders.sort((a, b) => b.paid - a.paid).slice(0, 10),
  };
}

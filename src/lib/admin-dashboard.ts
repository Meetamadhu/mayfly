import { creditOf, keptOf, razorpaySettings, type BillingOrder } from "./billing";
import { creditAlert } from "./credit-alert";
import { failedBuilds } from "./failed-builds";
import { explainFailure } from "./failure-help";
import { allLedgers, ledgerFor, ledgerOf, removedName } from "./ledger";
import { currentPlan } from "./plans";
import { revenueOf } from "./revenue";
import { moneySeconds } from "./sizes";
import type { State } from "./store";
import { timelineOldestFirst } from "./timeline";
import { isLiveStatus, type Environment } from "./types";

/**
 * The numbers on the admin dashboard (/admin), worked out from saved state. Days and months are UTC, the same as
 * the usage records and the Revenue panel. Every field is picked by name, so no secret leaves the server.
 */

export type Pair = { now: number; before: number };
export type DashboardMonth = { month: string; sold: number; used: number; payments: number; growth: number | null };
export type FeedKind = "wake" | "sleep" | "build" | "ready" | "failed" | "removed" | "credit" | "account" | "message";
export type FeedItem = { at: string; kind: FeedKind; who: string; what: string };
export type SearchItem = { kind: "preview" | "account" | "message"; label: string; detail: string; href: string; text: string };

/** What the admin sidebar and top bar need on every admin page. */
export type AdminNav = {
  slots: { total: number; used: number; awake: number };
  low: number;
  unread: number;
  /** Live chats with something new from a client. */
  chats: number;
  failed: number;
  requests: number;
  twoStep: boolean;
};

export type AdminDashboard = AdminNav & {
  at: string;
  includeTest: boolean;
  testPayments: number;
  paymentsOn: boolean;
  today: { previews: Pair; accounts: Pair; credit: Pair; awakeHours: Pair };
  accounts: { total: number; active: number; added: number };
  previews: { month: Pair; built: number };
  /** Mayfly keeps 31 days of usage, so the change compares the last 7 days with the 7 before. */
  awake: { hours: number; billedHours: number; week: Pair };
  /** The last 31 days, oldest first: what the awake time cost, and what it would have cost if previews never slept. */
  savings: { currency: string; days: { day: string; spend: number; alwaysOn: number }[] };
  /** The last six months, oldest first. */
  months: DashboardMonth[];
  spenders: { id: string | null; name: string; plan: string; paid: number; payments: number; creditLeft: number; low: boolean }[];
  feed: FeedItem[];
  lastBackup: string | null;
};

type Options = { chats?: number; nowMs?: number; includeTest?: boolean; paymentsOn?: boolean; slots?: number; costPerHour?: number; currency?: string; isDemo?: (env: Environment) => boolean };

const DAY = 86_400_000;
const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const paidAt = (order: BillingOrder) => order.paidAt ?? order.createdAt;

function monthKey(now: Date, back: number) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
}

function lowClients(state: State, paymentsOn: boolean) {
  return (state.users ?? []).filter((user) => !user.teamOwnerId && !user.suspendedAt && creditAlert(ledgerOf(state, user.id), paymentsOn));
}

/** `environments` should carry each preview's sleep state (getOverview adds it). */
export function adminNavOf(state: State, environments: Environment[], options: Options & { twoStep?: boolean } = {}): AdminNav {
  const paymentsOn = options.paymentsOn ?? razorpaySettings().enabled;
  const live = environments.filter((env) => isLiveStatus(env.status));
  return {
    slots: {
      total: options.slots ?? 10,
      used: live.length,
      awake: live.filter((env) => env.status === "ready" && env.sleep !== "asleep").length,
    },
    low: lowClients(state, paymentsOn).length,
    chats: options.chats ?? 0,
    unread: (state.messages ?? []).filter((message) => !message.read).length,
    failed: failedBuilds(environments, options.nowMs ?? Date.now()).length,
    requests: (state.repoRequests ?? []).length,
    twoStep: options.twoStep ?? Boolean(state.adminTwoStep),
  };
}

function nameOf(state: State, id: string | null) {
  if (id === null) return "This server";
  const user = state.users?.find((item) => item.id === id);
  return user ? user.name || user.email || "An account" : removedName(state, id);
}

function hadFailure(env: Environment) {
  return env.status === "failed" || env.destroyReason === "failed" || env.destroyReason === "stuck" || Boolean(env.events?.some((event) => event.type === "failed"));
}

function builtCleanly(env: Environment) {
  if (hadFailure(env) || env.status === "provisioning") return false;
  if (env.status === "destroyed") return Boolean(env.buildMs) || Boolean(env.events?.some((event) => event.type === "ready" || event.type === "built"));
  return true;
}

/** When something last happened to a preview. Sleeping and waking don't move updatedAt. */
const lastEventAt = (env: Environment) => (env.events ?? []).reduce((at, event) => (event.at > at ? event.at : at), env.updatedAt);

function previewFeed(env: Environment, demo: boolean): FeedItem[] {
  const who = demo ? "Demo preview" : `${env.repository} #${env.prNumber}`;
  const out: FeedItem[] = [];
  const events = timelineOldestFirst(env.events).slice(-12);
  events.forEach((event, i) => {
    const add = (kind: FeedKind, what: string) => out.push({ at: event.at, kind, who, what });
    // A build shows only until it finishes or fails.
    const building = !events.slice(i + 1).some((later) => ["ready", "failed", "destroyed"].includes(later.type));
    if (event.type === "woke") add("wake", "woke up for a visit");
    else if (event.type === "scheduled_wake") add("wake", "woke up for a scheduled review");
    else if (event.type === "visited") add("wake", "was visited");
    else if (event.type === "slept") add("sleep", "fell asleep, no visitors");
    else if (event.type === "opened" && building) add("build", "was created and is building");
    else if (event.type === "updated") add("build", "got a new commit");
    else if (event.type === "feedback") add("message", "got feedback");
    else if (event.type === "ready") add("ready", "is ready");
    else if (event.type === "destroyed") add("removed", "was removed");
    else if (event.type === "failed") {
      const why = (explainFailure(event.detail ?? env.error)?.title ?? event.detail?.split("\n")[0] ?? "").trim().replace(/\.$/, "");
      add("failed", why ? `couldn't be built: ${why.length > 70 ? `${why.slice(0, 69)}…` : why}` : "couldn't be built");
    }
  });
  return out;
}

export function adminDashboardOf(
  state: State,
  environments: Environment[],
  options: Options & { twoStep?: boolean; lastBackup?: string | null } = {},
): AdminDashboard {
  const nowMs = options.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const paymentsOn = options.paymentsOn ?? razorpaySettings().enabled;
  const includeTest = Boolean(options.includeTest);
  const isDemo = options.isDemo ?? (() => false);
  const revenue = revenueOf(state, { includeTest, nowMs });
  const today = dayKey(nowMs);
  const yesterday = dayKey(nowMs - DAY);
  const thisMonth = monthKey(now, 0);
  const lastMonth = monthKey(now, 1);
  const count = (times: string[], prefix: string) => times.filter((at) => at?.startsWith(prefix)).length;

  // Money. Each account's oldest credit is taken as spent first, which splits a month's sales into used and unused.
  const months = new Map(Array.from({ length: 7 }, (_, i) => monthKey(now, 6 - i)).map((month) => [month, { month, sold: 0, used: 0, payments: 0 }]));
  const credit: Pair = { now: 0, before: 0 };
  const feed: FeedItem[] = [];
  for (const { id, billing } of allLedgers(state)) {
    if (!billing) continue;
    let left = billing.spent;
    const paid = billing.orders.filter((order) => order.status === "paid").sort((a, b) => paidAt(a).localeCompare(paidAt(b)));
    for (const order of paid) {
      const bought = Math.max(0, creditOf(order) - (order.refunds ?? []).reduce((sum, refund) => sum + refund.credit, 0));
      const spent = Math.min(left, bought);
      left -= spent;
      if (order.mode === "test" && !includeTest) continue;
      const at = paidAt(order);
      // Refunded money was not sold, so it is neither used nor waiting to be used.
      const amount = keptOf(order);
      if (at.startsWith(today)) credit.now += amount;
      if (at.startsWith(yesterday)) credit.before += amount;
      const bucket = months.get(at.slice(0, 7));
      if (bucket && amount > 0) {
        bucket.sold += amount;
        bucket.used += bought > 0 ? (amount * spent) / bought : 0;
        bucket.payments += 1;
      }
      feed.push({ at, kind: "credit", who: nameOf(state, id), what: `added ₹${Math.round(creditOf(order)).toLocaleString("en-IN")} credit` });
    }
  }
  const all = [...months.values()];

  // Awake time.
  const days = state.usage?.days ?? {};
  const hours = (key: string) => (days[key]?.awakeSeconds ?? 0) / 3600;
  const span = (from: number, length: number) => Array.from({ length }, (_, i) => hours(dayKey(nowMs - (from + i) * DAY))).reduce((a, b) => a + b, 0);
  let monthSeconds = 0;
  let billedSeconds = 0;
  for (const [key, day] of Object.entries(days)) {
    if (!key.startsWith(thisMonth)) continue;
    monthSeconds += day.awakeSeconds;
    if (!paymentsOn) continue;
    const parts = day.repos ? Object.entries(day.repos) : null;
    if (!parts) {
      if (currentPlan(ledgerOf(state, null).plan).billed) billedSeconds += day.awakeSeconds;
      continue;
    }
    for (const [repository, part] of parts) {
      if (currentPlan(ledgerOf(state, ledgerFor(state, repository)).plan).billed) billedSeconds += part.awakeSeconds;
    }
  }
  if (state.usage?.month === thisMonth) monthSeconds = Math.max(monthSeconds, state.usage.awakeSeconds);

  const owners = (state.users ?? []).filter((user) => !user.teamOwnerId);
  const joined = owners.map((user) => user.createdAt);
  // Every preview counts, the built-in demo too, so these numbers agree with the Previews page.
  const created = environments.map((env) => env.createdAt);

  for (const user of owners) feed.push({ at: user.createdAt, kind: "account", who: nameOf(state, user.id), what: "created an account" });
  for (const message of (state.messages ?? []).slice(0, 10)) {
    feed.push({ at: message.createdAt, kind: "message", who: message.name, what: message.kind === "feedback" ? "sent feedback" : "sent a message" });
  }
  for (const env of [...environments].sort((a, b) => lastEventAt(b).localeCompare(lastEventAt(a))).slice(0, 20)) feed.push(...previewFeed(env, isDemo(env)));

  const lowIds = new Set(lowClients(state, paymentsOn).map((user) => user.id));
  return {
    ...adminNavOf(state, environments, { ...options, paymentsOn }),
    at: now.toISOString(),
    includeTest,
    testPayments: revenue.testPayments,
    paymentsOn,
    today: {
      previews: { now: count(created, today), before: count(created, yesterday) },
      accounts: { now: count(joined, today), before: count(joined, yesterday) },
      credit: { now: round(credit.now), before: round(credit.before) },
      awakeHours: { now: round(hours(today), 1), before: round(hours(yesterday), 1) },
    },
    accounts: { total: revenue.clients, active: revenue.activeClients, added: count(joined, thisMonth) },
    previews: {
      month: { now: count(created, thisMonth), before: count(created, lastMonth) },
      built: environments.filter((env) => env.createdAt.startsWith(thisMonth) && builtCleanly(env)).length,
    },
    awake: {
      hours: round(monthSeconds / 3600, 1),
      billedHours: round(Math.min(billedSeconds, monthSeconds) / 3600, 1),
      week: { now: round(span(0, 7), 1), before: round(span(7, 7), 1) },
    },
    savings: {
      currency: options.currency ?? "₹",
      days: Array.from({ length: 31 }, (_, i) => {
        const day = dayKey(nowMs - (30 - i) * DAY);
        const seconds = moneySeconds(days[day]);
        const cost = (n: number) => round((n / 3600) * (options.costPerHour ?? 0), 4);
        return { day, spend: cost(seconds.awake), alwaysOn: cost(seconds.awake + seconds.asleep) };
      }),
    },
    months: all.slice(1).map((month, i) => ({
      month: month.month,
      sold: round(month.sold),
      used: round(Math.min(month.used, month.sold)),
      payments: month.payments,
      growth: all[i].sold > 0 ? Math.round(((month.sold - all[i].sold) / all[i].sold) * 100) : null,
    })),
    spenders: revenue.topSpenders.slice(0, 3).map((spender) => ({
      id: spender.id && state.users?.some((user) => user.id === spender.id) ? spender.id : null,
      name: spender.id === null ? "This server" : spender.name,
      plan: spender.plan,
      paid: spender.paid,
      payments: spender.payments,
      creditLeft: spender.creditLeft,
      low: Boolean(spender.id && lowIds.has(spender.id)),
    })),
    feed: feed.filter((item) => Number.isFinite(Date.parse(item.at))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 40),
    lastBackup: options.lastBackup ?? null,
  };
}

/** What the admin search box looks through. */
export function adminSearchOf(state: State, environments: Environment[], isDemo: (env: Environment) => boolean = () => false): SearchItem[] {
  const previews = environments
    .filter((env) => env.status !== "destroyed")
    .map((env): SearchItem => {
      const label = isDemo(env) ? "Demo preview" : `${env.repository} #${env.prNumber}`;
      return {
        kind: "preview",
        label,
        detail: `${env.branch} · ${env.status === "failed" ? "failed" : env.status === "ready" ? (env.sleep === "asleep" ? "asleep" : "awake") : "building"}`,
        href: `/admin?tab=previews&find=${encodeURIComponent(`${env.repository} #${env.prNumber}`)}`,
        text: [label, env.repository, env.branch, env.author, env.title].filter(Boolean).join(" ").toLowerCase(),
      };
    });
  const accounts = (state.users ?? []).map((user): SearchItem => {
    const repos = Object.entries(state.repoOwners ?? {}).filter(([, owner]) => owner === user.id).map(([repo]) => repo);
    return {
      kind: "account",
      label: user.name || user.email || "Account",
      detail: user.email ? `Account · ${user.email}` : "Account",
      href: `/admin/accounts/${encodeURIComponent(user.id)}`,
      text: [user.name, user.email, user.githubLogin, ...repos].filter(Boolean).join(" ").toLowerCase(),
    };
  });
  const messages = (state.messages ?? []).slice(0, 50).map((message): SearchItem => ({
    kind: "message",
    label: message.name,
    detail: message.kind === "feedback" ? "Feedback" : "Message",
    href: "/messages",
    text: `${message.name} ${message.email}`.toLowerCase(),
  }));
  return [...previews, ...accounts, ...messages];
}

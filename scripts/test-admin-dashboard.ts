/**
 * Admin dashboard numbers and section links.
 * Run with: npx tsx scripts/test-admin-dashboard.ts
 */
import assert from "node:assert/strict";
import { adminDashboardOf, adminSearchOf } from "../src/lib/admin-dashboard";
import { failedBuilds } from "../src/lib/failed-builds";
import { revenueOf } from "../src/lib/revenue";
import { adminTabFrom } from "../src/lib/admin-tabs";
import { SECTION_MENUS, sectionPartFrom } from "../src/lib/section-menus";
import { sortAccounts, type AccountRow } from "../src/components/account-list";
import type { State } from "../src/lib/store";
import type { Environment } from "../src/lib/types";

const nowMs = Date.parse("2026-12-30T12:00:00.000Z");
const order = (id: string, amount: number, at: string, mode = "live") => ({ id, amount, status: "paid", mode, purpose: "credit", createdAt: at, paidAt: at });
const env = (id: string, createdAt: string, extra: Partial<Environment> = {}) =>
  ({ id, repository: "asha/web", prNumber: 4, branch: "fix-cart", status: "ready", sleep: "awake", createdAt, updatedAt: createdAt, comments: [], error: null, destroyReason: null, ...extra }) as Environment;
const environments = [
  env("a", "2026-12-30T08:00:00.000Z", { events: [{ at: "2026-12-30T11:00:00.000Z", type: "woke" }] }),
  env("b", "2026-12-29T08:00:00.000Z", { sleep: "asleep" }),
  env("c", "2026-12-10T08:00:00.000Z", { status: "failed", events: [{ at: "2026-12-10T08:01:00.000Z", type: "failed", detail: "No Dockerfile" }] }),
  env("d", "2026-11-10T08:00:00.000Z", { status: "destroyed", destroyReason: "merged" }),
];
const state = {
  environments,
  users: [
    { id: "u1", name: "Asha", email: "asha@example.com", createdAt: "2026-12-30T07:00:00.000Z", lastSignInAt: "2026-12-30T07:00:00.000Z", passwordHash: "scrypt$secret" },
    { id: "u2", name: "Ravi", createdAt: "2026-10-01T00:00:00.000Z" },
    { id: "u3", name: "Mem", createdAt: "2026-12-30T07:00:00.000Z", teamOwnerId: "u1" },
  ],
  repoOwners: { "asha/web": "u1" },
  accounts: {
    u1: {
      plan: { id: "payg", since: "2026-10-01T00:00:00.000Z", demo: false },
      billing: {
        credited: 3000,
        spent: 2900,
        warnBelow: 200,
        orders: [order("o3", 1000, "2026-12-30T09:00:00.000Z"), order("o2", 1000, "2026-11-05T00:00:00.000Z"), order("o1", 1000, "2026-10-05T00:00:00.000Z"), order("o4", 50, "2026-12-30T10:00:00.000Z", "test")],
      },
    },
  },
  messages: [{ id: "m", kind: "contact", name: "Meera", email: "m@example.com", message: "Hello there", createdAt: "2026-12-30T10:00:00.000Z", read: false }],
  usage: {
    month: "2026-12",
    awakeSeconds: 10800,
    asleepSeconds: 0,
    lastSampleAt: "2026-12-30T12:00:00.000Z",
    days: {
      "2026-12-30": { awakeSeconds: 7200, asleepSeconds: 0, repos: { "asha/web": { awakeSeconds: 7200, asleepSeconds: 0 } } },
      "2026-12-20": { awakeSeconds: 3600, asleepSeconds: 0, repos: { "ravi/app": { awakeSeconds: 3600, asleepSeconds: 0 } } },
    },
  },
  plan: { id: "sandbox", since: "2026-10-01T00:00:00.000Z", demo: false },
} as never as State;

const d = adminDashboardOf(state, environments, { nowMs, paymentsOn: true, slots: 7 });
assert.deepEqual(d.slots, { total: 7, used: 2, awake: 1 });
assert.deepEqual([d.low, d.unread, d.failed], [1, 1, 1]);
assert.deepEqual(d.today.previews, { now: 1, before: 1 });
assert.deepEqual(d.today.accounts, { now: 1, before: 0 });
assert.deepEqual(d.today.credit, { now: 1000, before: 0 });
assert.deepEqual(d.accounts, { total: 2, active: 1, added: 1 });
assert.deepEqual(d.previews, { month: { now: 3, before: 1 }, built: 2 });
assert.deepEqual(d.awake, { hours: 3, billedHours: 2, week: { now: 2, before: 1 } });
assert.equal(d.savings.days.length, 31);
assert.deepEqual([d.savings.days[0].day, d.savings.days[30].day], ["2026-11-30", "2026-12-30"]);
const slept = { ...state, usage: { ...state.usage!, days: { "2026-12-30": { awakeSeconds: 3600, asleepSeconds: 7200 } } } } as State;
assert.deepEqual(adminDashboardOf(slept, environments, { nowMs, paymentsOn: true, costPerHour: 3, currency: "₹" }).savings.days[30], { day: "2026-12-30", spend: 3, alwaysOn: 9 });
assert.deepEqual(d.months.slice(-3).map((m) => [m.sold, m.used]), [[1000, 1000], [1000, 1000], [1000, 900]]);
assert.equal(d.months[5].growth, 0);
assert.equal(d.months[3].growth, null);
assert.equal(d.spenders[0].low, true);
assert.equal(d.feed[0].kind, "wake");
assert.equal(adminDashboardOf(state, environments, { nowMs, paymentsOn: true, includeTest: true }).today.credit.now, 1050);
assert.equal(adminDashboardOf(state, environments, { nowMs, paymentsOn: false }).awake.billedHours, 0);
assert.equal(adminDashboardOf({ environments: [] }, [], { nowMs, paymentsOn: true }).months.length, 6);
const demo = env("demo", "2026-12-30T09:00:00.000Z", { events: [{ at: "2026-12-30T09:00:00.000Z", type: "opened" }, { at: "2026-12-30T09:00:01.000Z", type: "ready" }, { at: "2026-12-30T11:30:00.000Z", type: "slept" }] });
const withDemo = adminDashboardOf(state, [...environments, demo], { nowMs, paymentsOn: true, isDemo: (item) => item.id === "demo" });
assert.equal(withDemo.today.previews.now, 2);
assert.deepEqual(withDemo.previews, { month: { now: 4, before: 1 }, built: 3 });
assert.deepEqual([withDemo.feed[0].who, withDemo.feed[0].kind], ["Demo preview", "sleep"]);
assert.ok(!withDemo.feed.some((item) => item.kind === "build"));
const building = env("e", "2026-12-30T11:00:00.000Z", { status: "provisioning", events: [{ at: "2026-12-30T11:00:00.000Z", type: "opened" }] });
assert.equal(adminDashboardOf({ environments: [building] }, [building], { nowMs, paymentsOn: true }).feed[0].kind, "build");

// A failed build still counts after Mayfly removes its preview, for seven days or until the pull request has a newer one.
const gone = (id: string, prNumber: number, at: string, extra: Partial<Environment> = {}) =>
  env(id, at, { prNumber, status: "destroyed", destroyReason: "failed", destroyedAt: at, ...extra });
const failing = [
  gone("f1", 21, "2026-12-30T11:00:00.000Z"),
  gone("f2", 22, "2026-12-29T11:00:00.000Z", { destroyReason: "stuck" }),
  gone("f3", 23, "2026-12-20T11:00:00.000Z"),
  gone("f4", 24, "2026-12-30T09:00:00.000Z"),
  env("f5", "2026-12-30T10:00:00.000Z", { prNumber: 24, repository: "Asha/Web" }),
  gone("f6", 25, "2026-12-30T09:00:00.000Z", { destroyReason: "manual" }),
  env("f7", "2026-12-30T11:55:00.000Z", { prNumber: 26, status: "failed" }),
  gone("f8", 27, "2026-12-30T08:00:00.000Z"),
  gone("f9", 27, "2026-12-30T09:30:00.000Z"),
];
assert.deepEqual(failedBuilds(failing, nowMs).map((item) => item.id), ["f7", "f1", "f9", "f2"]);
assert.equal(adminDashboardOf({ environments: failing }, failing, { nowMs, paymentsOn: true }).failed, 4);

// Refunded money is neither sold nor waiting to be used; a payment refunded in full is not a payment.
const refunded = {
  environments: [],
  users: [{ id: "u1", name: "Asha", createdAt: "2026-10-01T00:00:00.000Z" }],
  accounts: {
    u1: {
      billing: {
        credited: 900,
        spent: 450,
        warnBelow: 0,
        orders: [
          { ...order("r1", 1000, "2026-12-30T09:00:00.000Z"), refunds: [{ id: "rfnd_1", amount: 1000, credit: 1000, at: "2026-12-30T10:00:00.000Z" }] },
          { ...order("r2", 1000, "2026-12-30T08:00:00.000Z"), refunds: [{ id: "rfnd_2", amount: 100, credit: 100, at: "2026-12-30T10:00:00.000Z" }] },
        ],
      },
    },
  },
} as never as State;
const back = adminDashboardOf(refunded, [], { nowMs, paymentsOn: true });
assert.deepEqual([back.months[5].sold, back.months[5].used, back.months[5].payments, back.today.credit.now], [900, 450, 1, 900]);
const rev = revenueOf(refunded, { nowMs });
assert.deepEqual([rev.total, rev.thisMonth, rev.payments, rev.refunded, rev.creditUnused, rev.topSpenders[0].paid], [900, 900, 1, 1100, 450, 900]);
assert.equal(back.months[5].sold - back.months[5].used, rev.creditUnused);

const search = adminSearchOf(state, environments);
assert.ok(search.some((item) => item.text.includes("fix-cart")));
assert.ok(!JSON.stringify([d, search]).includes("scrypt"));

assert.equal(adminTabFrom("", ""), "dashboard");
assert.equal(adminTabFrom("?tab=people", "#invoices"), "money");

// Every link in the submenus opens its own part, and older links still land on the right one.
for (const [section, items] of Object.entries(SECTION_MENUS)) {
  for (const item of items) {
    const url = new URL(item.href, "http://localhost");
    assert.equal(sectionPartFrom(section as keyof typeof SECTION_MENUS, url.pathname, url.search, url.hash), item.id, `${section}: ${item.label}`);
  }
}
assert.equal(sectionPartFrom("payments", "/payments", "", ""), "recent");
assert.equal(sectionPartFrom("accounts", "/admin", "?tab=people&q=asha", "#accounts"), "all");
assert.equal(sectionPartFrom("accounts", "/admin/accounts/u1", "", ""), "all");
assert.equal(sectionPartFrom("settings", "/admin", "?tab=settings", ""), "setup-check");

// The accounts list: each order, with names breaking ties and people who never signed in counted as longest ago.
const row = (name: string, more: Partial<AccountRow>): AccountRow => ({ id: name, name, createdAt: "2026-12-01T00:00:00.000Z", repositories: [], plan: "Sandbox", credit: 0, ...more });
const people = [
  row("Meera", { credit: 50, lastSignInAt: "2026-12-20T00:00:00.000Z", createdAt: "2026-12-03T00:00:00.000Z" }),
  row("asha", { credit: -10, repositories: ["a/b", "a/c"] }),
  row("Cleo", { credit: 50, lastSignInAt: "2026-12-29T00:00:00.000Z", repositories: ["c/d"] }),
];
const inOrder = (key: Parameters<typeof sortAccounts>[1]["key"], down: boolean) => sortAccounts(people, { key, down }).map((user) => user.name).join(" ");
assert.equal(inOrder("joined", true), "Meera asha Cleo");
assert.equal(inOrder("name", false), "asha Cleo Meera");
assert.equal(inOrder("credit", false), "asha Cleo Meera");
assert.equal(inOrder("credit", true), "Cleo Meera asha");
assert.equal(inOrder("signin", true), "Cleo Meera asha");
assert.equal(inOrder("signin", false), "asha Meera Cleo");
assert.equal(inOrder("repos", true), "asha Cleo Meera");
assert.equal(adminTabFrom("", "#accounts"), "people");
assert.equal(adminTabFrom("?accounts=low", ""), "people");
assert.equal(adminTabFrom("", "#setup-check"), "settings");
assert.equal(adminTabFrom("?from=preview", ""), "previews");
assert.equal(adminTabFrom("?tab=nope", ""), "dashboard");
console.log("ok - admin dashboard");

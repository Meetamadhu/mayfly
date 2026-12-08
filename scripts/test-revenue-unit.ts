/**
 * Admin revenue: totals, months, active clients and top spenders, from state alone.
 * Run with: npx tsx scripts/test-revenue-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const r = await import("../src/lib/revenue");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const nowMs = Date.parse("2026-12-08T10:00:00.000Z");
  const order = (id: string, amount: number, at: string, mode = "live", status = "paid") => ({ id, amount, status, mode, purpose: "credit", createdAt: at, paidAt: at, paymentId: `pay_${id}` });
  const state = {
    environments: [],
    plan: { id: "payg", since: "2026-01-01T00:00:00.000Z", demo: false },
    billing: { credited: 300, spent: 50, orders: [order("s1", 300, "2026-10-02T00:00:00.000Z")], warnBelow: 200 },
    users: [
      { id: "u-asha", name: "Asha", email: "asha@example.com", createdAt: "2026-09-01T00:00:00.000Z", lastSignInAt: "2026-12-01T00:00:00.000Z" },
      { id: "u-ravi", name: "Ravi", email: "ravi@example.com", createdAt: "2026-09-01T00:00:00.000Z", lastSignInAt: "2026-08-01T00:00:00.000Z" },
      { id: "u-mem", name: "Member", email: "m@example.com", createdAt: "2026-09-01T00:00:00.000Z", lastSignInAt: "2026-12-07T00:00:00.000Z", teamOwnerId: "u-ravi" },
      { id: "u-new", name: "New", email: "new@example.com", createdAt: "2026-09-01T00:00:00.000Z" },
    ],
    accounts: {
      "u-asha": {
        plan: { id: "payg", since: "2026-09-01T00:00:00.000Z", demo: false },
        billing: {
          credited: 2500,
          spent: 400,
          orders: [order("a1", 2000, "2026-12-03T00:00:00.000Z"), order("a2", 500, "2026-11-20T00:00:00.000Z"), order("a3", 900, "2026-12-04T00:00:00.000Z", "live", "created"), order("a4", 1, "2026-12-05T00:00:00.000Z", "test")],
          warnBelow: 200,
        },
      },
      "u-ravi": { billing: { credited: 1000, spent: 1200, orders: [order("r1", 1000, "2026-05-01T00:00:00.000Z")], warnBelow: 200 } },
    },
  } as never as Parameters<typeof r.revenueOf>[0];

  check("only paid live orders count, test ones are noted", () => {
    const rev = r.revenueOf(state, { nowMs });
    assert.equal(rev.total, 3800);
    assert.equal(rev.payments, 4);
    assert.equal(rev.thisMonth, 2000);
    assert.equal(rev.lastMonth, 500);
    assert.equal(rev.testPayments, 1);
    assert.equal(rev.testAmount, 1);
  });

  check("test payments can be included", () => {
    const rev = r.revenueOf(state, { nowMs, includeTest: true });
    assert.equal(rev.total, 3801);
    assert.equal(rev.thisMonth, 2001);
  });

  check("credit used and unused (overspent ledgers count as none unused)", () => {
    const rev = r.revenueOf(state, { nowMs });
    assert.equal(rev.creditUsed, 1650);
    assert.equal(rev.creditUnused, 250 + 2100);
  });

  check("six months, oldest first; older payments fall outside", () => {
    const rev = r.revenueOf(state, { nowMs });
    assert.deepEqual(rev.months.map((m) => m.month), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    assert.equal(rev.months[3].amount, 300);
    assert.equal(rev.months[5].amount, 2000);
  });

  check("clients: members don't count, a member signing in makes the owner active", () => {
    const rev = r.revenueOf(state, { nowMs });
    assert.equal(rev.clients, 3);
    assert.equal(rev.activeClients, 2, "Asha signed in, and Ravi's member did");
    assert.equal(rev.payingClients, 2, "the server's own ledger is not a client");
  });

  check("top spenders, highest first, with plan and credit left", () => {
    const rev = r.revenueOf(state, { nowMs });
    assert.deepEqual(rev.topSpenders.map((s) => s.name), ["Asha", "Ravi", "This server (no account)"]);
    assert.equal(rev.topSpenders[0].paid, 2500);
    assert.equal(rev.topSpenders[0].creditLeft, 2100);
    assert.equal(rev.topSpenders[0].lastPaidAt, "2026-12-03T00:00:00.000Z");
    assert.equal(rev.topSpenders[1].creditLeft, -200);
    assert.equal(rev.topSpenders[2].id, null);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * Moving the server's own plan, credit and payments (from before accounts) to one account. No server needed.
 * Run with: npx tsx scripts/test-move-server-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const l = await import("../src/lib/ledger");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const now = "2026-12-01T10:00:00.000Z";
  const env = (repository: string, prNumber: number) => ({ repository, prNumber }) as never;
  const paid = (id: string, amount: number) => ({ id, amount, status: "paid", mode: "test", purpose: "credit", createdAt: now, paidAt: now, paymentId: `pay_${id}` });
  const base = () =>
    ({
      environments: [env("acme/web", 1), env("Acme/Web", 2), env("acme/api", 3), env("ravi/app", 4)],
      plan: { id: "payg", since: now, demo: false },
      billing: { credited: 1500, spent: 120.5, orders: [paid("o1", 1000), paid("o2", 500), { ...paid("o3", 200), status: "created" }], warnBelow: 200 },
      users: [
        { id: "u-madhu", name: "Madhu", email: "madhu@example.com", createdAt: now },
        { id: "u-ravi", name: "Ravi", email: "ravi@example.com", createdAt: now },
      ],
      repoOwners: { "ravi/app": "u-ravi" },
      accounts: { "u-ravi": { billing: { credited: 100, spent: 0, orders: [paid("r1", 100)], warnBelow: 200 } } },
    }) as never as Parameters<typeof l.moveServerLedger>[0];

  check("the server's plan, credit and every order move to the account", () => {
    const state = base();
    const result = l.moveServerLedger(state, "u-madhu", { repositories: true });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.plan, "payg");
    assert.equal(result.credit, 1379.5);
    assert.equal(result.payments, 2, "only paid orders are counted");
    const mine = l.ledgerOf(state, "u-madhu");
    assert.equal(mine.plan?.id, "payg");
    assert.equal(mine.billing?.orders.length, 3, "an unfinished order moves too, so a late payment lands on the account");
    assert.equal(l.ledgerWithOrder(state, "o3")?.id, "u-madhu");
  });

  check("the server starts over with no plan and no credit", () => {
    const state = base();
    l.moveServerLedger(state, "u-madhu", { repositories: true });
    assert.equal(state.plan, undefined);
    assert.equal(state.billing, undefined);
  });

  check("repositories nobody owns go to the account; owned ones stay with their owner", () => {
    const state = base();
    const result = l.moveServerLedger(state, "u-madhu", { repositories: true });
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.deepEqual(result.repositories, ["acme/api", "acme/web"]);
    assert.equal(state.repoOwners?.["acme/web"], "u-madhu");
    assert.equal(state.repoOwners?.["ravi/app"], "u-ravi");
    assert.equal(l.ledgerFor(state, "Acme/Web"), "u-madhu", "their previews now bill the account");
  });

  check("the demo's repository can be kept with the server", () => {
    const state = base();
    const result = l.moveServerLedger(state, "u-madhu", { repositories: true, keep: ["ACME/api"] });
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.deepEqual(result.repositories, ["acme/web"]);
    assert.equal(state.repoOwners?.["acme/api"], undefined);
  });

  check("repositories can be left alone", () => {
    const state = base();
    const result = l.moveServerLedger(state, "u-madhu", { repositories: false });
    assert.ok(result.ok && result.repositories.length === 0);
    assert.equal(state.repoOwners?.["acme/web"], undefined);
  });

  check("an account that already has credit or payments is refused, and nothing changes", () => {
    const state = base();
    const before = JSON.stringify(state);
    const result = l.moveServerLedger(state, "u-ravi", { repositories: true });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.code, "account_has_billing");
    assert.equal(JSON.stringify(state), before);
  });

  check("an unknown account is refused", () => {
    const state = base();
    const result = l.moveServerLedger(state, "u-nobody", { repositories: true });
    assert.equal(!result.ok && result.code, "no_user");
    assert.equal(state.billing?.credited, 1500);
  });

  check("a server that never chose a plan hands over the site default, not Sandbox", () => {
    const state = base();
    state.plan = undefined;
    const result = l.moveServerLedger(state, "u-madhu", { repositories: false });
    assert.ok(result.ok);
    assert.equal(l.ledgerOf(state, "u-madhu").plan?.id, "payg");
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

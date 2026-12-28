/**
 * Promo codes without a server: making codes, quotes (discount rounding, expiry, limits, once per account),
 * holds moving to a new checkout (the old order loses its discount), confirming paid orders, free credit, and
 * the order fields surviving a reload only when they add up.
 * Run with: npx tsx scripts/test-promo-codes-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const p = await import("../src/lib/promo-codes");
  const b = await import("../src/lib/billing");
  const { receiptHtml } = await import("../src/lib/receipt");
  type State = import("../src/lib/store").State;
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const now = new Date("2026-12-15T10:00:00.000Z");
  const T = now.getTime();

  check("new codes are checked: name, kind, value range, past last day, uses, duplicates", () => {
    assert.ok("error" in p.newPromoCode({ code: "ab", kind: "percent", value: 10 }, [], now));
    assert.ok("error" in p.newPromoCode({ code: "GOOD", kind: "percent", value: 91 }, [], now));
    assert.ok("error" in p.newPromoCode({ code: "GOOD", kind: "percent", value: 0 }, [], now));
    assert.ok("error" in p.newPromoCode({ code: "GOOD", kind: "credit", value: 10001 }, [], now));
    assert.ok("error" in p.newPromoCode({ code: "GOOD", kind: "free", value: 10 }, [], now));
    assert.ok("error" in p.newPromoCode({ code: "GOOD", kind: "percent", value: 10, expires: "2026-12-14" }, [], now));
    assert.ok("error" in p.newPromoCode({ code: "GOOD", kind: "percent", value: 10, maxUses: 1.5 }, [], now));
    const made = p.newPromoCode({ code: " pilot-20 ", kind: "percent", value: 20, expires: "2026-12-31", maxUses: 5, note: "  pilot  " }, [], now);
    assert.ok("promo" in made);
    assert.equal(made.promo.code, "PILOT-20");
    assert.equal(made.promo.expiresAt, "2026-12-31T18:29:59.999Z");
    assert.equal(made.promo.maxUses, 5);
    assert.equal(made.promo.note, "pilot");
    assert.ok("error" in p.newPromoCode({ code: "pilot-20", kind: "credit", value: 10 }, [made.promo], now));
  });

  const fresh = (): State => {
    const pct = p.newPromoCode({ code: "PILOT20", kind: "percent", value: 20, maxUses: 2 }, [], now);
    const free = p.newPromoCode({ code: "FREE500", kind: "credit", value: 500 }, [], now);
    const old = p.newPromoCode({ code: "OLD10", kind: "percent", value: 10, expires: "2026-12-15" }, [], now);
    assert.ok("promo" in pct && "promo" in free && "promo" in old);
    return { environments: [], promoCodes: [pct.promo, free.promo, old.promo] };
  };

  check("quotes: the server's price, rounded down to whole rupees, at least ₹1 to pay", () => {
    const state = fresh();
    assert.deepEqual(p.quotePromo(state, "u-a", "pilot20", 1000, T), { ok: true, code: "PILOT20", kind: "percent", percent: 20, base: 1000, off: 200, pay: 800, credit: 1000 });
    const odd = p.quotePromo(state, "u-a", "PILOT20", 7, T);
    assert.ok(odd.ok && odd.kind === "percent" && odd.off === 1 && odd.pay === 6);
    assert.equal(p.quotePromo(state, "u-a", "PILOT20", 4, T).ok, false, "a discount below ₹1 doesn't apply");
    assert.equal(p.discountOf(1, 90), 0);
    assert.equal(p.discountOf(10, 90), 9);
    assert.deepEqual(p.quotePromo(state, "u-a", "FREE500", null, T), { ok: true, code: "FREE500", kind: "credit", credit: 500 });
    assert.equal(p.quotePromo(state, "u-a", "NOPE", 1000, T).ok, false);
    assert.equal(p.quotePromo(state, "u-a", "PILOT20", null, T).ok, false, "a discount needs an amount");
  });

  check("expired and turned-off codes don't work", () => {
    const state = fresh();
    assert.equal(p.quotePromo(state, "u-a", "OLD10", 1000, T).ok, true);
    const late = p.quotePromo(state, "u-a", "OLD10", 1000, Date.parse("2026-12-15T18:30:00.000Z"));
    assert.ok(!late.ok && /expired/.test(late.error));
    state.promoCodes![0].off = true;
    assert.equal(p.quotePromo(state, "u-a", "PILOT20", 1000, T).ok, false);
  });

  check("holds count against the limit and lapse; a new checkout moves the account's hold and strips the old order", () => {
    const state = fresh();
    state.accounts = { "u-a": { billing: { ...b.emptyBilling(), orders: [] } } };
    const addOrder = (id: string) => {
      const order = { id, amount: 800, status: "created" as const, mode: "test" as const, purpose: "credit" as const, createdAt: now.toISOString(), credit: 1000, promo: "PILOT20", discount: 200 };
      state.accounts!["u-a"].billing = b.addOrder(state.accounts!["u-a"].billing, order, T);
    };
    p.holdPromo(state, "u-a", "PILOT20", "order_AAAAAA01", 200, T);
    addOrder("order_AAAAAA01");
    p.holdPromo(state, "u-b", "PILOT20", "order_BBBBBB01", 200, T);
    const full = p.quotePromo(state, "u-c", "PILOT20", 1000, T + 1000);
    assert.ok(!full.ok && /fully used/.test(full.error), "two holds fill a two-use code");
    assert.equal(p.quotePromo(state, "u-a", "PILOT20", 1000, T + 1000).ok, true, "the account's own hold doesn't block it");
    p.holdPromo(state, "u-a", "PILOT20", "order_AAAAAA02", 200, T + 1000);
    addOrder("order_AAAAAA02");
    const orders = state.accounts!["u-a"].billing!.orders;
    assert.equal(orders.find((o) => o.id === "order_AAAAAA01")!.promo, undefined, "the older unpaid order loses its discount");
    assert.equal(b.creditOf(orders.find((o) => o.id === "order_AAAAAA01")!), 800, "so paying it adds only what was paid");
    assert.equal(orders.find((o) => o.id === "order_AAAAAA02")!.promo, "PILOT20");
    assert.equal(state.promoCodes![0].uses.filter((u) => u.accountId === "u-a").length, 1, "one hold per account");
    assert.equal(p.quotePromo(state, "u-c", "PILOT20", 1000, T + p.HOLD_MS + 2000).ok, true, "lapsed holds stop counting");
  });

  check("a paid order turns its hold into a use, once; the account can't use the code again", () => {
    const state = fresh();
    p.holdPromo(state, "u-a", "PILOT20", "order_AAAAAA01", 200, T);
    p.confirmPromo(state, "u-a", "PILOT20", "order_AAAAAA01", 200, T + 5000);
    p.confirmPromo(state, "u-a", "PILOT20", "order_AAAAAA01", 200, T + 6000);
    assert.equal(p.usedCount(state.promoCodes![0]), 1);
    const again = p.quotePromo(state, "u-a", "PILOT20", 1000, T + 7000);
    assert.ok(!again.ok && /already used/.test(again.error));
    // Paid after the hold lapsed: still recorded as used.
    p.confirmPromo(state, "u-b", "PILOT20", "order_BBBBBB01", 200, T + p.HOLD_MS * 3);
    assert.equal(p.usedCount(state.promoCodes![0]), 2);
  });

  check("free credit: redeemed once per account, adds credit without an order", () => {
    const state = fresh();
    p.redeemCredit(state, "u-a", "FREE500", T);
    assert.equal(p.quotePromo(state, "u-a", "FREE500", null, T).ok, false);
    assert.equal(p.quotePromo(state, "u-b", "FREE500", null, T).ok, true);
    const billing = b.addFreeCredit(b.emptyBilling(), 500);
    assert.equal(billing.credited, 500);
    assert.equal(billing.orders.length, 0);
    const summary = p.promoSummary(state, T).find((row) => row.code === "FREE500")!;
    assert.equal(summary.used, 1);
    assert.equal(summary.given, 500);
  });

  check("paid orders credit the full amount; saved promo fields only load when they add up", () => {
    const order = { id: "order_PROMO0001", amount: 800, status: "created" as const, mode: "test" as const, purpose: "credit" as const, createdAt: now.toISOString(), credit: 1000, promo: "PILOT20", discount: 200 };
    const paid = b.markPaid(b.addOrder(undefined, order, T), order.id, "pay_PROMO0001", T);
    assert.equal(paid.billing.credited, 1000);
    const receipt = receiptHtml(paid.order!, {}, { name: "Asha" });
    assert.match(receipt, /Amount paid<\/td><td class="n">₹800\.00/);
    assert.match(receipt, /Promo code PILOT20<\/td><td class="n">-₹200\.00/);
    assert.match(receipt, /₹1,000\.00 of Mayfly credit/);
    const loaded = b.asBilling(JSON.parse(JSON.stringify(paid.billing)))!;
    assert.equal(loaded.orders[0].credit, 1000);
    const forged = b.asBilling({ ...paid.billing, orders: [{ ...order, credit: 5000 }] })!;
    assert.equal(forged.orders[0].credit, undefined, "credit that doesn't equal amount + discount is dropped");
    assert.equal(b.creditOf(forged.orders[0]), 800);
  });

  check("saved codes reload; damaged ones are dropped", () => {
    const state = fresh();
    p.redeemCredit(state, "u-a", "FREE500", T);
    const back = p.asPromoCodes(JSON.parse(JSON.stringify(state.promoCodes)))!;
    assert.equal(back.length, 3);
    assert.equal(back[1].uses.length, 1);
    assert.equal(p.asPromoCodes([{ code: "x", kind: "percent", value: 10, createdAt: now.toISOString() }, { code: "OKAY", kind: "percent", value: 95, createdAt: now.toISOString() }])!.length, 0);
  });

  console.log(`\n${passed} promo code checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

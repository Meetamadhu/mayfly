/**
 * GST invoices without a server: settings checks, GSTIN, tax split, numbering by financial year, words, HTML.
 * Run with: npx tsx scripts/test-invoices-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const inv = await import("../src/lib/invoices");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const seller = { sellerName: "Test Seller", address: "1 Road\nKochi", gstin: "32ABCDE1234F1Z5", mode: "inclusive" as const, prefix: "MF", sac: "998315" };

  check("GSTINs are tidied and checked", () => {
    assert.equal(inv.cleanGstin(" 32abcde1234f1z5 "), "32ABCDE1234F1Z5");
    assert.equal(inv.cleanGstin("32ABCDE1234F1Z"), null);
    assert.equal(inv.cleanGstin("99ABCDE1234F1Z5"), null, "unknown state code");
    assert.equal(inv.stateOfGstin("29ABCDE1234F1Z5")?.name, "Karnataka");
  });

  check("settings need a name and address, and a GSTIN unless not registered", () => {
    assert.match(inv.invoiceSettingsProblem({ address: "x", mode: "inclusive" }) ?? "", /business name/);
    assert.match(inv.invoiceSettingsProblem({ sellerName: "A", address: "x", mode: "inclusive" }) ?? "", /GSTIN/);
    assert.equal(inv.invoiceSettingsProblem({ sellerName: "A", address: "x", mode: "unregistered" }), null);
    assert.match(inv.invoiceSettingsProblem({ sellerName: "A", address: "x", mode: "unregistered", gstin: "nope" }) ?? "", /GSTIN/);
    assert.equal(inv.invoiceSettingsProblem({ ...seller }), null);
    assert.equal(inv.invoicesReady(inv.asInvoiceSettings(seller)), true);
    assert.equal(inv.invoicesReady(inv.asInvoiceSettings({ ...seller, gstin: "" })), false);
    assert.equal(inv.asInvoiceSettings({ ...seller, prefix: "bad prefix!" })?.prefix, "MF");
  });

  check("prices include GST: same state splits CGST + SGST", () => {
    const a = inv.invoiceAmounts(1000, seller, { gstin: "32ZZZZZ9999Z1Z5" });
    assert.equal(a.kind, "intra");
    assert.equal(a.taxable, 847.46);
    assert.equal(a.cgst + a.sgst, 152.54);
    assert.equal(Math.round((a.taxable + a.cgst + a.sgst) * 100) / 100, 1000);
  });

  check("another state pays IGST; no GSTIN counts as the seller's state", () => {
    const b = inv.invoiceAmounts(500, seller, { gstin: "29ZZZZZ9999Z1Z5" });
    assert.equal(b.kind, "inter");
    assert.equal(b.igst, 76.27);
    assert.equal(inv.invoiceAmounts(500, seller, undefined).kind, "intra");
  });

  check("not registered: no GST", () => {
    const c = inv.invoiceAmounts(500, { ...seller, mode: "unregistered" }, undefined);
    assert.deepEqual([c.kind, c.taxable, c.cgst, c.igst], ["none", 500, 0, 0]);
  });

  check("financial years run April to March in India's time", () => {
    assert.equal(inv.financialYear("2026-04-01T00:00:00.000Z"), "2026-27");
    assert.equal(inv.financialYear("2026-03-31T19:00:00.000Z"), "2026-27", "already 1 April in India");
    assert.equal(inv.financialYear("2027-01-15T00:00:00.000Z"), "2026-27");
    assert.equal(inv.financialYear("2026-03-15T00:00:00.000Z"), "2025-26");
  });

  check("live payments are numbered in payment order across accounts; test ones aren't", () => {
    const order = (id: string, at: string, mode = "live") => ({ id, amount: 100, status: "paid", mode, purpose: "credit", createdAt: at, paidAt: at });
    const state = {
      environments: [],
      invoiceSettings: inv.asInvoiceSettings(seller),
      invoiceCounters: { "2026-27": 4 },
      billing: { credited: 0, spent: 0, warnBelow: 0, orders: [order("order_s1", "2026-12-03T00:00:00Z")] },
      accounts: {
        a: { billing: { credited: 0, spent: 0, warnBelow: 0, orders: [order("order_a2", "2026-12-05T00:00:00Z"), order("order_a1", "2026-12-01T00:00:00Z"), order("order_t", "2026-12-02T00:00:00Z", "test")] } },
        b: { billing: { credited: 0, spent: 0, warnBelow: 0, orders: [order("order_b1", "2027-04-02T00:00:00Z")] } },
      },
    } as never as Parameters<typeof inv.numberInvoices>[0];
    assert.equal(inv.numberInvoices(state), 4);
    const no = (ledger: { billing?: { orders: { id: string; invoiceNo?: string }[] } } | undefined, id: string) => ledger?.billing?.orders.find((o) => o.id === id)?.invoiceNo;
    assert.equal(no(state.accounts!.a, "order_a1"), "MF/2026-27/0005");
    assert.equal(no(state, "order_s1"), "MF/2026-27/0006");
    assert.equal(no(state.accounts!.a, "order_a2"), "MF/2026-27/0007");
    assert.equal(no(state.accounts!.a, "order_t"), undefined);
    assert.equal(no(state.accounts!.b, "order_b1"), "MF/2027-28/0001");
    assert.equal(inv.numberInvoices(state), 0, "numbers are given once");
  });

  check("amounts in words, Indian style", () => {
    assert.equal(inv.rupeesInWords(118000.5), "One Lakh Eighteen Thousand Rupees and Fifty Paise Only");
    assert.equal(inv.rupeesInWords(500), "Five Hundred Rupees Only");
    assert.equal(inv.rupeesInWords(21), "Twenty One Rupees Only");
  });

  check("the invoice page shows both parties, the split and escapes text", () => {
    const html = inv.invoiceHtml(
      { id: "order_x1", amount: 1000, status: "paid", mode: "live", purpose: "credit", createdAt: "2026-12-01T00:00:00Z", paidAt: "2026-12-01T00:00:00Z", paymentId: "pay_x1", invoiceNo: "MF/2026-27/0001" },
      inv.asInvoiceSettings(seller)!,
      { name: "Asha", email: "asha@example.com", details: { legalName: "Asha <Tech>", gstin: "29ZZZZZ9999Z1Z5", address: "Bengaluru" } },
    );
    assert.match(html, /Tax Invoice/);
    assert.match(html, /MF\/2026-27\/0001/);
    assert.match(html, /IGST @ 18%/);
    assert.match(html, /Asha &lt;Tech&gt;/);
    assert.match(html, /Karnataka \(29\)/);
    assert.match(html, /998315/);
    const test = inv.invoiceHtml(
      { id: "order_t1", amount: 1, status: "paid", mode: "test", purpose: "credit", createdAt: "2026-12-01T00:00:00Z" },
      inv.asInvoiceSettings(seller)!,
      { name: "Asha" },
    );
    assert.match(test, /not a tax invoice/);
  });

  const { receiptHtml } = await import("../src/lib/receipt");
  check("the receipt escapes text and shows refunds", () => {
    const order = { id: "order_r1", amount: 500, status: "paid" as const, mode: "live" as const, purpose: "credit" as const, createdAt: "2026-12-01T00:00:00Z", paidAt: "2026-12-01T20:00:00Z", paymentId: "pay_r1" };
    const html = receiptHtml(order, { settings: inv.asInvoiceSettings({ ...seller, sellerName: "<b>Seller</b>" }) }, { name: "<script>x</script>" });
    assert.match(html, /&lt;b&gt;Seller/);
    assert.ok(!html.includes("<script>x"));
    assert.match(html, /02 Dec 2026/, "the date is India's");
    assert.match(html, />Paid</);
    const part = receiptHtml({ ...order, refunds: [{ id: "rfnd_1", amount: 200, credit: 200, at: order.paidAt }] }, {}, { name: "Asha" });
    assert.match(part, /Partly refunded/);
    assert.match(part, /Kept after refund<\/td><td class="n">₹300\.00/);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

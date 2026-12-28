import { creditOf, type BillingOrder } from "./billing";
import { MAYFLY_LOGO, esc, money, rupeesInWords, type InvoiceSettings, type InvoiceTo } from "./invoices";

/** Business details for the top of the receipt. Until the admin saves them, only Mayfly's name and address on the web show. */
export type ReceiptSeller = { settings?: InvoiceSettings; website?: string };
export type ReceiptBuyer = { name: string; email?: string; details?: InvoiceTo };

/** RCT-<Razorpay's payment id>: the same number every time, and easy to find in the Razorpay Dashboard. */
export function receiptNo(order: BillingOrder) {
  return `RCT-${(order.paymentId ?? order.id).replace(/^(pay|order)_/, "")}`;
}

function istDateTime(iso: string) {
  const shown = new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
  return `${shown} IST`;
}

/** The receipt for a paid order as a printable HTML page (Print → Save as PDF in the browser). */
export function receiptHtml(order: BillingOrder, seller: ReceiptSeller, buyer: ReceiptBuyer, options: { admin?: boolean } = {}): string {
  const { settings, website } = seller;
  const test = order.mode === "test";
  const number = receiptNo(order);
  const credit = creditOf(order);
  const discount = order.promo && order.discount ? order.discount : 0;
  const refunded = Math.round((order.refunds ?? []).reduce((sum, r) => sum + r.amount, 0) * 100) / 100;
  const status = refunded <= 0 ? "Paid" : refunded >= order.amount ? "Refunded" : "Partly refunded";
  const what = order.purpose === "plan" && order.planId === "payg" ? "Pay as you go plan start" : "Prepaid credit top-up";
  const lines = (s: string) => esc(s).replace(/\n/g, "<br>");
  const row = (label: string, value: string) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const gst = settings?.gstin ? `GSTIN: ${esc(settings.gstin)}` : "";
  const contact = [settings?.email ? esc(settings.email) : "", website ? esc(website) : ""].filter(Boolean).join(" · ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Receipt ${esc(number)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #eef3f1; color: #111827; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .bar { max-width: 760px; margin: 24px auto 0; display: flex; justify-content: flex-end; align-items: center; gap: 16px; }
  .bar p { margin: 0 auto 0 0; color: #92400e; }
  .bar a { color: inherit; }
  .bar button { font: inherit; font-weight: 600; padding: 8px 16px; border-radius: 8px; border: 1px solid #0b1320; background: #0b1320; color: #fff; cursor: pointer; }
  .sheet { max-width: 760px; margin: 16px auto 24px; background: #fff; padding: 40px 44px; border-radius: 10px; box-shadow: 0 2px 14px rgba(11, 19, 32, 0.08); }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 32px; padding-bottom: 20px; border-bottom: 3px solid #0f766e; }
  .brand { display: flex; gap: 14px; min-width: 0; }
  .brand svg { width: 56px; height: 56px; flex: none; }
  .brand strong { display: block; font-size: 18px; line-height: 1.3; color: #0b1320; }
  .title { text-align: right; flex: none; }
  h1 { margin: 0 0 4px; font-size: 24px; line-height: 1.2; color: #0b1320; }
  .muted { color: #4b5563; }
  .status { display: inline-block; margin-top: 6px; padding: 2px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; background: #d9f5ec; color: #115e59; }
  .status[data-refunded] { background: #fdeccf; color: #92400e; }
  .test { margin: 16px 0 0; padding: 8px 12px; border: 1px dashed #d97706; border-radius: 8px; background: #fff7e6; color: #92400e; font-weight: 600; }
  .parts { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; margin: 24px 0; }
  h2 { margin: 0 0 6px; font-size: 14px; color: #0f766e; }
  .parts > div { min-width: 0; overflow-wrap: anywhere; }
  dl { margin: 0; }
  dl div { display: flex; gap: 12px; }
  dt { flex: 0 0 92px; color: #4b5563; }
  dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 10px; border-bottom: 1px solid #e5e7eb; text-align: left; vertical-align: top; }
  th { background: #f1f7f5; color: #0b1320; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .totals { width: 320px; margin: 8px 0 0 auto; }
  .totals .sum td { font-weight: 700; font-size: 17px; border-top: 2px solid #0b1320; border-bottom: 0; }
  .words { margin: 16px 0 0; }
  footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: 13px; color: #4b5563; }
  @media (max-width: 640px) {
    .bar { margin: 12px 16px; flex-wrap: wrap; }
    .sheet { padding: 24px 18px; margin: 0; border-radius: 0; }
    header { flex-direction: column; gap: 18px; }
    .title { text-align: left; }
    .parts { grid-template-columns: 1fr; gap: 20px; }
    .totals { width: 100%; }
  }
  @media print {
    @page { margin: 14mm; }
    body { background: #fff; }
    .bar { display: none; }
    .sheet { box-shadow: none; margin: 0; max-width: none; padding: 0; }
  }
</style>
</head>
<body>
<div class="bar">
  ${options.admin && !settings ? `<p>Your business name and address aren't on receipts yet. <a href="/admin#invoices">Add them in Admin</a>.</p>` : ""}
  <button type="button" onclick="window.print()">Print or save as PDF</button>
</div>
<main class="sheet">
  <header>
    <div class="brand">
      ${MAYFLY_LOGO}
      <div>
        <strong>${esc(settings?.sellerName ?? "Mayfly")}</strong>
        <div class="muted">${[settings ? lines(settings.address) : "", gst, contact].filter(Boolean).join("<br>")}</div>
      </div>
    </div>
    <div class="title">
      <h1>Payment receipt</h1>
      <div class="muted">${esc(number)}</div>
      <span class="status"${refunded > 0 ? " data-refunded" : ""}>${status}</span>
    </div>
  </header>
  ${test ? `<p class="test">Test payment. No money was taken.</p>` : ""}
  <section class="parts">
    <div>
      <h2>Received from</h2>
      <strong>${esc(buyer.details?.legalName ?? buyer.name)}</strong><br>
      ${[
        buyer.details?.address ? lines(buyer.details.address) : "",
        buyer.details?.gstin ? `GSTIN: ${esc(buyer.details.gstin)}` : "",
        buyer.email ? esc(buyer.email) : "",
      ]
        .filter(Boolean)
        .join("<br>")}
    </div>
    <div>
      <h2>Payment details</h2>
      <dl>
        ${row("Date", esc(istDateTime(order.paidAt ?? order.createdAt)))}
        ${row("Paid through", "Razorpay")}
        ${order.paymentId ? row("Payment ID", esc(order.paymentId)) : ""}
        ${row("Order ID", esc(order.id))}
        ${order.invoiceNo ? row("Invoice no.", esc(order.invoiceNo)) : ""}
      </dl>
    </div>
  </section>
  <table>
    <thead><tr><th>Description</th><th class="n">Amount</th></tr></thead>
    <tbody><tr><td>${what}<br><span class="muted">${money(credit)} of Mayfly credit for preview hosting</span></td><td class="n">${money(order.amount + discount)}</td></tr></tbody>
  </table>
  <table class="totals">
    <tbody>
      ${discount ? `<tr><td>Promo code ${esc(order.promo!)}</td><td class="n">-${money(discount)}</td></tr>` : ""}
      <tr class="sum"><td>Amount paid</td><td class="n">${money(order.amount)}</td></tr>
      ${refunded > 0 ? `<tr><td>Refunded</td><td class="n">-${money(refunded)}</td></tr><tr><td>Kept after refund</td><td class="n">${money(Math.max(0, order.amount - refunded))}</td></tr>` : ""}
    </tbody>
  </table>
  <p class="words"><strong>Amount paid in words:</strong> ${esc(rupeesInWords(order.amount))}</p>
  <footer>
    This is a payment receipt, not a tax invoice. It is computer-generated and needs no signature.
  </footer>
</main>
</body>
</html>`;
}

import type { BillingOrder } from "./billing";
import { allLedgers, removedName } from "./ledger";
import type { State } from "./store";

/**
 * GST invoices for Razorpay payments.
 *
 * The seller (Mayfly's owner) sets their business details in Admin; nothing here is made up. Each client can add
 * their legal name, GSTIN and address on Billing, so the invoice is a B2B tax invoice they can claim input credit on.
 *
 * Two modes:
 *   - "inclusive": the amount paid already includes 18% GST. The invoice splits it into taxable value and GST:
 *     CGST 9% + SGST 9% when the client is in the seller's state (or gave no GSTIN), IGST 18% when in another state.
 *   - "unregistered": the seller isn't GST-registered yet, so the invoice shows no GST and says so.
 *
 * Invoice numbers are consecutive per Indian financial year (April to March), e.g. MF/2026-27/0001, and are given to
 * live payments in the order they were paid. Test payments get a test invoice marked "not a tax invoice".
 */

export const GST_RATE = 18;
export type InvoiceMode = "inclusive" | "unregistered";

export interface InvoiceSettings {
  sellerName: string;
  address: string;
  /** Required for "inclusive". */
  gstin?: string;
  /** Services Accounting Code printed on each line. */
  sac?: string;
  mode: InvoiceMode;
  /** Letters before the number, e.g. "MF" → MF/2026-27/0001. */
  prefix: string;
  email?: string;
}

export interface InvoiceTo {
  legalName?: string;
  gstin?: string;
  address?: string;
}

/** Next number per financial year, e.g. { "2026-27": 3 } means 3 invoices were numbered. */
export type InvoiceCounters = Record<string, number>;

export const STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
};

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function cleanGstin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const gstin = value.trim().toUpperCase();
  if (!GSTIN.test(gstin) || !STATE_CODES[gstin.slice(0, 2)]) return null;
  return gstin;
}

export function stateOfGstin(gstin: string | undefined) {
  if (!gstin) return null;
  const code = gstin.slice(0, 2);
  return STATE_CODES[code] ? { code, name: STATE_CODES[code] } : null;
}

function text(value: unknown, max: number) {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

export function asInvoiceSettings(value: unknown): InvoiceSettings | undefined {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Record<string, unknown>;
  const sellerName = text(r.sellerName, 120);
  const address = text(r.address, 400);
  if (!sellerName || !address) return undefined;
  const gstin = cleanGstin(r.gstin) ?? undefined;
  const sac = typeof r.sac === "string" && /^\d{4,8}$/.test(r.sac.trim()) ? r.sac.trim() : undefined;
  const prefix = typeof r.prefix === "string" && /^[A-Za-z0-9-]{1,10}$/.test(r.prefix.trim()) ? r.prefix.trim().toUpperCase() : "MF";
  const email = typeof r.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim()) ? r.email.trim().slice(0, 120) : undefined;
  const mode: InvoiceMode = r.mode === "unregistered" ? "unregistered" : "inclusive";
  return { sellerName, address, ...(gstin ? { gstin } : {}), ...(sac ? { sac } : {}), mode, prefix, ...(email ? { email } : {}) };
}

/** What is wrong with settings an admin sent, or null. */
export function invoiceSettingsProblem(value: unknown): string | null {
  if (!value || typeof value !== "object") return "Send the invoice details as JSON.";
  const r = value as Record<string, unknown>;
  if (!text(r.sellerName, 120)) return "Enter the business name for invoices.";
  if (!text(r.address, 400)) return "Enter the business address for invoices.";
  const mode = r.mode === "unregistered" ? "unregistered" : "inclusive";
  if (r.gstin !== undefined && r.gstin !== "" && !cleanGstin(r.gstin)) return "That GSTIN doesn't look right. It has 15 characters, like 32ABCDE1234F1Z5.";
  if (mode === "inclusive" && !cleanGstin(r.gstin)) return "Enter your GSTIN, or pick \"Not GST-registered yet\".";
  if (r.sac !== undefined && r.sac !== "" && !(typeof r.sac === "string" && /^\d{4,8}$/.test(r.sac.trim()))) return "The SAC code is 4 to 8 digits.";
  if (r.prefix !== undefined && r.prefix !== "" && !(typeof r.prefix === "string" && /^[A-Za-z0-9-]{1,10}$/.test(r.prefix.trim()))) {
    return "The invoice prefix is up to 10 letters or digits.";
  }
  return null;
}

/** Settings complete enough to issue invoices. */
export function invoicesReady(settings: InvoiceSettings | undefined): settings is InvoiceSettings {
  return Boolean(settings && settings.sellerName && settings.address && (settings.mode === "unregistered" || settings.gstin));
}

export function asInvoiceTo(value: unknown): InvoiceTo | undefined {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Record<string, unknown>;
  const legalName = text(r.legalName, 120);
  const gstin = cleanGstin(r.gstin) ?? undefined;
  const address = text(r.address, 400);
  if (!legalName && !gstin && !address) return undefined;
  return { ...(legalName ? { legalName } : {}), ...(gstin ? { gstin } : {}), ...(address ? { address } : {}) };
}

export function invoiceToProblem(value: unknown): string | null {
  if (!value || typeof value !== "object") return "Send the details as JSON.";
  const r = value as Record<string, unknown>;
  if (r.gstin !== undefined && r.gstin !== "" && !cleanGstin(r.gstin)) return "That GSTIN doesn't look right. It has 15 characters, like 29ABCDE1234F1Z5.";
  return null;
}

export function asInvoiceCounters(value: unknown): InvoiceCounters | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: InvoiceCounters = {};
  for (const [year, n] of Object.entries(value as Record<string, unknown>)) {
    if (/^\d{4}-\d{2}$/.test(year) && typeof n === "number" && Number.isInteger(n) && n >= 0) out[year] = n;
  }
  return out;
}

/** Indian financial year of a time, in India's time zone: April 2026 to March 2027 is "2026-27". */
export function financialYear(iso: string) {
  const ist = new Date(Date.parse(iso) + 330 * 60 * 1000);
  const year = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

/**
 * Gives an invoice number to every paid live order that has none, oldest payment first, counting on from the
 * financial year's last number. Changes the state in place; returns how many were numbered.
 */
export function numberInvoices(state: State): number {
  if (!invoicesReady(state.invoiceSettings)) return 0;
  const prefix = state.invoiceSettings.prefix;
  const waiting: BillingOrder[] = [];
  for (const { billing } of allLedgers(state)) {
    for (const order of billing?.orders ?? []) {
      if (order.status === "paid" && order.mode === "live" && !order.invoiceNo) waiting.push(order);
    }
  }
  if (waiting.length === 0) return 0;
  waiting.sort((a, b) => (a.paidAt ?? a.createdAt).localeCompare(b.paidAt ?? b.createdAt));
  const counters = { ...(state.invoiceCounters ?? {}) };
  for (const order of waiting) {
    const year = financialYear(order.paidAt ?? order.createdAt);
    counters[year] = (counters[year] ?? 0) + 1;
    order.invoiceNo = `${prefix}/${year}/${String(counters[year]).padStart(4, "0")}`;
  }
  state.invoiceCounters = counters;
  return waiting.length;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export type InvoiceAmounts = {
  total: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** "intra": CGST + SGST; "inter": IGST; "none": not registered. */
  kind: "intra" | "inter" | "none";
};

/** Splits an amount that already includes GST. Place of supply is the client's GSTIN state, else the seller's. */
export function invoiceAmounts(total: number, settings: InvoiceSettings, buyer: InvoiceTo | undefined): InvoiceAmounts {
  if (settings.mode === "unregistered") return { total, taxable: total, cgst: 0, sgst: 0, igst: 0, kind: "none" };
  const taxable = round2((total * 100) / (100 + GST_RATE));
  const tax = round2(total - taxable);
  const sellerState = settings.gstin?.slice(0, 2);
  const buyerState = buyer?.gstin?.slice(0, 2) ?? sellerState;
  if (buyerState !== sellerState) return { total, taxable, cgst: 0, sgst: 0, igst: tax, kind: "inter" };
  const cgst = round2(tax / 2);
  return { total, taxable, cgst, sgst: round2(tax - cgst), igst: 0, kind: "intra" };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number) {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

/** Rupees in words, Indian style: 1,18,000.50 → "One Lakh Eighteen Thousand Rupees and Fifty Paise Only". */
export function rupeesInWords(amount: number) {
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  const parts: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  const words = `${parts.length ? parts.join(" ") : "Zero"} Rupees`;
  return `${words}${paise ? ` and ${belowHundred(paise)} Paise` : ""} Only`;
}

/** public/icons/favicon.svg, inline: invoices and receipts are also saved as single files. */
export const MAYFLY_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Mayfly"><rect width="512" height="512" rx="120" fill="#0b1320"/><path d="M305 103 H207 A100 100 0 0 0 107 203 V310 A100 100 0 0 0 207 410 H313 A100 100 0 0 0 413 310 V205" fill="none" stroke="#e6efea" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/><path d="M178 218 V296 M178 257 A40 40 0 0 1 258 257 V296 M258 257 A40 40 0 0 1 338 257 V296" fill="none" stroke="#e6efea" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/><g fill="#3ddbb0"><circle cx="347.5" cy="164" r="25"/><circle cx="385" cy="130" r="14.5"/><circle cx="414" cy="104.5" r="11"/><circle cx="437.5" cy="85" r="7.5"/></g></svg>`;

export function esc(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function money(n: number) {
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function istDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** The invoice as a printable HTML page (Print → Save as PDF in the browser). */
export function invoiceHtml(
  order: BillingOrder,
  settings: InvoiceSettings,
  buyer: { name: string; email?: string; details?: InvoiceTo },
): string {
  const test = order.mode === "test";
  const amounts = invoiceAmounts(order.amount, settings, buyer.details);
  const registered = settings.mode === "inclusive";
  const title = test ? "Test invoice" : registered ? "Tax Invoice" : "Invoice";
  const number = order.invoiceNo ?? (test ? "TEST" : "Not numbered yet");
  const paidAt = order.paidAt ?? order.createdAt;
  const sellerState = stateOfGstin(settings.gstin);
  const buyerState = stateOfGstin(buyer.details?.gstin) ?? sellerState;
  const what =
    order.purpose === "plan" && order.planId === "payg"
      ? "Mayfly Pay as you go: plan start with prepaid credit for preview hosting"
      : "Mayfly prepaid credit for preview hosting";
  // A promo discount is given at the time of sale, so the invoice is for the amount paid and says why it is lower.
  const promoNote =
    order.promo && order.discount
      ? ` (₹${(order.amount + order.discount).toLocaleString("en-IN")} of credit, ₹${order.discount.toLocaleString("en-IN")} off with promo code ${order.promo})`
      : "";
  const lines = (s: string) => esc(s).replace(/\n/g, "<br>");
  const taxRows =
    amounts.kind === "intra"
      ? `<tr><td>CGST @ ${GST_RATE / 2}%</td><td class="n">${money(amounts.cgst)}</td></tr><tr><td>SGST @ ${GST_RATE / 2}%</td><td class="n">${money(amounts.sgst)}</td></tr>`
      : amounts.kind === "inter"
        ? `<tr><td>IGST @ ${GST_RATE}%</td><td class="n">${money(amounts.igst)}</td></tr>`
        : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} ${esc(number)}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; background: #eef1f6; color: #111827; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .sheet { max-width: 780px; margin: 24px auto; background: #fff; padding: 40px 44px; border-radius: 10px; box-shadow: 0 2px 14px rgba(15, 29, 58, 0.08); }
  .bar { max-width: 780px; margin: 24px auto 0; display: flex; justify-content: flex-end; gap: 8px; }
  .bar button { font: inherit; font-weight: 600; padding: 8px 16px; border-radius: 8px; border: 1px solid #0f1d3a; background: #0f1d3a; color: #fff; cursor: pointer; }
  header { display: flex; justify-content: space-between; gap: 24px; border-bottom: 3px solid #f2c46d; padding-bottom: 16px; }
  h1 { margin: 0; font-size: 24px; color: #0f1d3a; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .brand svg { width: 52px; height: 52px; flex: none; }
  .muted { color: #5b6476; }
  .test { margin: 16px 0 0; padding: 8px 12px; border: 1px dashed #d97706; border-radius: 8px; background: #fff7e6; color: #92400e; font-weight: 600; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 20px 0; }
  .parties h2 { margin: 0 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #5b6476; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e5e7eb; text-align: left; vertical-align: top; }
  th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #5b6476; background: #f7f8fb; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .totals { width: 320px; margin: 12px 0 0 auto; }
  .totals tr:last-child td { font-weight: 700; font-size: 16px; border-top: 2px solid #0f1d3a; border-bottom: 0; }
  .words { margin: 12px 0 0; }
  footer { margin-top: 28px; font-size: 12px; color: #5b6476; }
  @media (max-width: 640px) { .sheet { padding: 24px 18px; margin: 0; border-radius: 0; } .parties { grid-template-columns: 1fr; } header { flex-direction: column; } .totals { width: 100%; } }
  @media print { body { background: #fff; } .bar { display: none; } .sheet { box-shadow: none; margin: 0; max-width: none; padding: 0; } }
</style>
</head>
<body>
<div class="bar"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
<main class="sheet">
  <header>
    <div class="brand">
      ${MAYFLY_LOGO}
      <div>
        <h1>${esc(title)}</h1>
        <div class="muted">${registered ? "Original for recipient" : "Seller is not registered under GST"}</div>
      </div>
    </div>
    <div>
      <div><strong>Invoice no.</strong> ${esc(number)}</div>
      <div><strong>Date</strong> ${esc(istDate(paidAt))}</div>
      ${buyerState && registered ? `<div><strong>Place of supply</strong> ${esc(buyerState.name)} (${esc(buyerState.code)})</div>` : ""}
    </div>
  </header>
  ${test ? `<p class="test">Test payment: this is not a tax invoice. No money was taken.</p>` : ""}
  <section class="parties">
    <div>
      <h2>From</h2>
      <strong>${esc(settings.sellerName)}</strong><br>
      ${lines(settings.address)}<br>
      ${settings.gstin ? `GSTIN: ${esc(settings.gstin)}<br>` : ""}
      ${sellerState ? `State: ${esc(sellerState.name)} (${esc(sellerState.code)})<br>` : ""}
      ${settings.email ? `${esc(settings.email)}` : ""}
    </div>
    <div>
      <h2>Billed to</h2>
      <strong>${esc(buyer.details?.legalName ?? buyer.name)}</strong><br>
      ${buyer.details?.address ? `${lines(buyer.details.address)}<br>` : ""}
      ${buyer.details?.gstin ? `GSTIN: ${esc(buyer.details.gstin)}<br>` : ""}
      ${buyer.email ? esc(buyer.email) : ""}
    </div>
  </section>
  <table>
    <thead><tr><th>#</th><th>Description</th>${settings.sac ? "<th>SAC</th>" : ""}<th class="n">${registered ? "Taxable value" : "Amount"}</th></tr></thead>
    <tbody><tr><td>1</td><td>${esc(what + promoNote)}</td>${settings.sac ? `<td>${esc(settings.sac)}</td>` : ""}<td class="n">${money(amounts.taxable)}</td></tr></tbody>
  </table>
  <table class="totals">
    <tbody>
      ${registered ? `<tr><td>Taxable value</td><td class="n">${money(amounts.taxable)}</td></tr>` : ""}
      ${taxRows}
      <tr><td>Total</td><td class="n">${money(amounts.total)}</td></tr>
    </tbody>
  </table>
  <p class="words"><strong>Amount in words:</strong> ${esc(rupeesInWords(amounts.total))}</p>
  <p class="muted">Paid through Razorpay. Payment ${esc(order.paymentId ?? "–")} · Order ${esc(order.id)}</p>
  <footer>
    ${registered ? "Tax is not payable on reverse charge basis. " : "The seller is not registered under GST, so no GST is charged. "}This is a computer-generated invoice and needs no signature.
  </footer>
</main>
</body>
</html>`;
}

/** The month of a time in India's time zone, "YYYY-MM". */
export function istMonth(iso: string) {
  return new Date(Date.parse(iso) + 330 * 60 * 1000).toISOString().slice(0, 7);
}

export type GstRow = {
  invoiceNo: string;
  date: string;
  client: string;
  clientGstin: string;
  placeOfSupply: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  paymentId: string;
  orderId: string;
};

/**
 * Every numbered (live, paid) invoice in a month (India time), oldest first, for the accountant's GST return.
 * Call numberInvoices first so new payments are included.
 */
export function gstRows(state: State, month: string): GstRow[] {
  const settings = state.invoiceSettings;
  if (!invoicesReady(settings)) return [];
  const users = new Map((state.users ?? []).map((user) => [user.id, user]));
  const rows: GstRow[] = [];
  for (const { id, billing } of allLedgers(state)) {
    const details = id ? state.accounts?.[id]?.invoiceTo : undefined;
    const user = id ? users.get(id) : undefined;
    for (const order of billing?.orders ?? []) {
      if (order.status !== "paid" || order.mode !== "live" || !order.invoiceNo) continue;
      const at = order.paidAt ?? order.createdAt;
      if (istMonth(at) !== month) continue;
      const amounts = invoiceAmounts(order.amount, settings, details);
      const place = stateOfGstin(details?.gstin) ?? stateOfGstin(settings.gstin);
      rows.push({
        invoiceNo: order.invoiceNo,
        date: new Date(Date.parse(at) + 330 * 60 * 1000).toISOString().slice(0, 10),
        client: details?.legalName ?? user?.name ?? (id === null ? "This server (no account)" : removedName(state, id)),
        clientGstin: details?.gstin ?? "",
        placeOfSupply: place ? `${place.code}-${place.name}` : "",
        taxable: amounts.taxable,
        cgst: amounts.cgst,
        sgst: amounts.sgst,
        igst: amounts.igst,
        total: amounts.total,
        paymentId: order.paymentId ?? "",
        orderId: order.id,
      });
    }
  }
  return rows.sort((a, b) => a.invoiceNo.localeCompare(b.invoiceNo, "en", { numeric: true }));
}

function csvCell(value: string | number) {
  const text = typeof value === "number" ? value.toFixed(2) : value;
  // Quote everything; a leading = + - @ could be read as a formula by spreadsheets.
  const safe = /^[=+\-@]/.test(text) && typeof value !== "number" ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The month's invoices as CSV, with a totals row. B2B = the client gave a GSTIN; B2C otherwise. */
export function gstCsv(rows: GstRow[]) {
  const head = ["Invoice no", "Date", "Client", "Client GSTIN", "Type", "Place of supply", "Taxable value", "CGST", "SGST", "IGST", "Total", "Razorpay payment", "Order"];
  const lines = rows.map((row) =>
    [row.invoiceNo, row.date, row.client, row.clientGstin, row.clientGstin ? "B2B" : "B2C", row.placeOfSupply, row.taxable, row.cgst, row.sgst, row.igst, row.total, row.paymentId, row.orderId]
      .map(csvCell)
      .join(","),
  );
  const sum = (key: "taxable" | "cgst" | "sgst" | "igst" | "total") => Math.round(rows.reduce((total, row) => total + row[key], 0) * 100) / 100;
  const totals = ["Total", "", `${rows.length} invoices`, "", "", "", sum("taxable"), sum("cgst"), sum("sgst"), sum("igst"), sum("total"), "", ""].map(csvCell).join(",");
  return `﻿${[head.map(csvCell).join(","), ...lines, totals].join("\r\n")}\r\n`;
}

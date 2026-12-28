/**
 * GST invoices over HTTP: invoices stay off until the admin saves business details; a client then opens an invoice
 * for each paid order, numbered once; a client sets their GSTIN; another client can't open it; members can't,
 * team admins can; a client can't change the seller settings.
 * Run: npm run build && node scripts/test-invoices.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13036.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13036;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = randomBytes(24).toString("hex");
const ADMIN = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

function sessionCookie(userId) {
  const key = createHash("sha256").update(`mayfly-user-session:${SESSION_SECRET}`).digest();
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `mayfly_user=${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}

const now = "2026-12-01T10:00:00.000Z";
const paid = (id, amount, at, mode = "live") => ({ id, amount, status: "paid", mode, purpose: "credit", createdAt: at, paidAt: at, paymentId: `pay_${id.slice(6)}` });
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
];
const accounts = {
  "u-asha": { billing: { credited: 1501, spent: 0, warnBelow: 200, orders: [paid("order_asha02", 500, "2026-12-05T10:00:00.000Z"), paid("order_asha01", 1000, "2026-12-02T10:00:00.000Z"), paid("order_ashat1", 1, "2026-12-03T10:00:00.000Z", "test")] } },
  "u-ravi": { billing: { credited: 2000, spent: 0, warnBelow: 200, orders: [paid("order_ravi01", 2000, "2026-12-04T10:00:00.000Z")] } },
};
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users, accounts }));

let log = "";
const mayfly = spawn(process.execPath, ["dist/server.js"], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(PORT),
    MONGODB_URI: " ",
    PREVIEW_RUNTIME: "process",
    PREVIEW_BASE_URL: BASE,
    DEMO_PREVIEW: "",
    PREVIEW_REPOS: "",
    MAYFLY_ADMIN_TOKEN: ADMIN,
    MAYFLY_SESSION_SECRET: SESSION_SECRET,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (chunk) => (log += chunk));
mayfly.stderr.on("data", (chunk) => (log += chunk));

async function api(method, url, body, cookie, extra = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { origin: BASE, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, type: res.headers.get("content-type") ?? "", disposition: res.headers.get("content-disposition") ?? "" };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const asha = sessionCookie("u-asha");
const ravi = sessionCookie("u-ravi");

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }

  const b0 = await api("GET", "/api/billing", undefined, asha);
  check(b0.status === 200 && b0.json.invoices.ready === false && b0.json.orders.every((o) => !o.invoiceNo), "invoices are off until the admin saves business details", b0.json.invoices);
  check((await api("GET", "/api/billing/invoice/order_asha01", undefined, asha)).status === 409, "an invoice can't be opened before then");

  const early = await api("GET", "/api/billing/receipt/order_asha01", undefined, asha);
  check(early.status === 200 && /<strong>Mayfly<\/strong>/.test(early.text) && !/Add them in Admin/.test(early.text), "a receipt opens before then, with Mayfly's name only");
  check(/Add them in Admin/.test((await api("GET", "/api/admin/receipt/order_asha01", undefined, undefined, admin)).text), "the admin's copy says the business details are missing");

  const seller = { sellerName: "Madhu Tech", address: "Technopark\nThiruvananthapuram", gstin: "32ABCDE1234F1Z5", sac: "998315", mode: "inclusive", prefix: "MF" };
  check((await api("PUT", "/api/admin/invoice-settings", seller, asha)).status === 401, "a client can't change the seller settings");
  check((await api("PUT", "/api/admin/invoice-settings", { ...seller, gstin: "" }, undefined, admin)).status === 400, "prices with GST need a GSTIN");
  const saved = await api("PUT", "/api/admin/invoice-settings", seller, undefined, admin);
  check(saved.status === 200 && saved.json.ready === true && saved.json.settings.gstin === seller.gstin, "the admin saves the business details", saved.json);
  check((await api("GET", "/api/admin/invoice-settings", undefined, undefined, admin)).json.settings.sellerName === "Madhu Tech", "the admin reads them back");

  const b1 = await api("GET", "/api/billing", undefined, asha);
  const nos = Object.fromEntries(b1.json.orders.map((o) => [o.id, o.invoiceNo]));
  check(b1.json.invoices.ready && nos.order_asha01 === "MF/2026-27/0001" && nos.order_asha02 === "MF/2026-27/0003" && !nos.order_ashat1, "live payments get numbers in payment order (test ones don't)", nos);
  const ravis = await api("GET", "/api/billing", undefined, ravi);
  check(ravis.json.orders[0].invoiceNo === "MF/2026-27/0002", "numbers run across all clients");
  check((await api("GET", "/api/billing", undefined, asha)).json.orders.find((o) => o.id === "order_asha01").invoiceNo === "MF/2026-27/0001", "numbers don't change later");

  const page = await api("GET", "/api/billing/invoice/order_asha01", undefined, asha);
  check(page.status === 200 && page.type.startsWith("text/html") && /Tax Invoice/.test(page.text) && /MF\/2026-27\/0001/.test(page.text) && /CGST @ 9%/.test(page.text), "the client opens a tax invoice with CGST + SGST", page.text.slice(0, 200));
  check((await api("GET", "/api/billing/invoice/order_asha01?download=1", undefined, asha)).disposition.startsWith("attachment"), "the invoice can be downloaded as a file");
  check(/not a tax invoice/.test((await api("GET", "/api/billing/invoice/order_ashat1", undefined, asha)).text), "a test payment gets a sample invoice");
  check((await api("GET", "/api/billing/invoice/order_ravi01", undefined, asha)).status === 404, "a client can't open another client's invoice");
  check((await api("GET", "/api/billing/invoice/order_asha01")).status === 401, "visitors can't open invoices");
  check((await api("GET", "/api/billing/invoice/order_asha01", undefined, sessionCookie("u-mem"))).status === 403, "team members can't open invoices");
  check((await api("GET", "/api/billing/invoice/order_asha01", undefined, sessionCookie("u-adm"))).status === 200, "team admins can");

  check((await api("PUT", "/api/billing/invoice-details", { gstin: "bad" }, asha)).status === 400, "a wrong GSTIN is refused");
  const details = await api("PUT", "/api/billing/invoice-details", { legalName: "Asha Labs Pvt Ltd", gstin: "29abcde1234f1z5", address: "Bengaluru" }, asha);
  check(details.status === 200 && details.json.invoiceTo.gstin === "29ABCDE1234F1Z5", "the client saves their GSTIN and address", details.json.invoiceTo);
  check((await api("PUT", "/api/billing/invoice-details", { legalName: "X" }, sessionCookie("u-adm"))).status === 403, "team admins can't change the invoice details");
  const igst = await api("GET", "/api/billing/invoice/order_asha01", undefined, asha);
  check(/Asha Labs Pvt Ltd/.test(igst.text) && /IGST @ 18%/.test(igst.text) && /Karnataka/.test(igst.text), "a client in another state gets IGST", igst.text.length);

  // GST summary for the accountant, and admins opening any invoice.
  check((await api("GET", "/api/admin/gst-summary?month=2026-12", undefined, asha)).status === 401, "clients can't see the GST summary");
  const summary = await api("GET", "/api/admin/gst-summary?month=2026-12", undefined, undefined, admin);
  check(
    summary.status === 200 && summary.json.totals.count === 3 && summary.json.totals.total === 3500 && summary.json.invoices[0].invoiceNo === "MF/2026-27/0001",
    "the admin sees the month's invoices and totals (live only)",
    summary.json,
  );
  const ashaRow = summary.json.invoices.find((row) => row.orderId === "order_asha01");
  check(ashaRow.clientGstin === "29ABCDE1234F1Z5" && ashaRow.igst === 152.54 && ashaRow.client === "Asha Labs Pvt Ltd", "summary rows carry the client's GSTIN and tax split", ashaRow);
  check((await api("GET", "/api/admin/gst-summary?month=2026-11", undefined, undefined, admin)).json.totals.count === 0, "another month is empty");
  const csv = await api("GET", "/api/admin/gst-summary?month=2026-12&format=csv", undefined, undefined, admin);
  const csvLines = csv.text.trim().split("\r\n");
  check(
    csv.type.startsWith("text/csv") && csv.disposition.includes("mayfly-gst-2026-12.csv") && csvLines.length === 5 && csvLines[1].includes('"B2B"') && csvLines[4].startsWith('"Total"'),
    "the summary downloads as CSV with a totals row",
    csvLines,
  );
  const adminInvoice = await api("GET", "/api/admin/invoice/order_ravi01", undefined, undefined, admin);
  check(adminInvoice.status === 200 && /MF\/2026-27\/0002/.test(adminInvoice.text) && /Ravi/.test(adminInvoice.text), "the admin opens any client's invoice");
  check((await api("GET", "/api/admin/invoice/order_ravi01", undefined, asha)).status === 401, "clients can't use the admin invoice link");
  // Receipts carry the logo and the same business details.
  const receipt = await api("GET", "/api/billing/receipt/order_asha01", undefined, asha);
  check(
    receipt.type.startsWith("text/html") && /aria-label="Mayfly"/.test(receipt.text) && /Madhu Tech/.test(receipt.text) && /Technopark<br>Thiruvananthapuram/.test(receipt.text) && /GSTIN: 32ABCDE1234F1Z5/.test(receipt.text),
    "the receipt has the logo, business name, address and GSTIN",
  );
  check(/Asha Labs Pvt Ltd/.test(receipt.text) && /pay_asha01/.test(receipt.text) && /RCT-asha01/.test(receipt.text) && /₹1,000\.00/.test(receipt.text), "and the client, payment id, receipt number and amount");
  check(/No money was taken/.test((await api("GET", "/api/billing/receipt/order_ashat1", undefined, asha)).text), "a test payment's receipt says so");
  check((await api("GET", "/api/billing/receipt/order_asha01?download=1", undefined, asha)).disposition.startsWith("attachment"), "the receipt can be downloaded as a file");
  check((await api("GET", "/api/billing/receipt/order_ravi01", undefined, asha)).status === 404, "a client can't open another client's receipt");
  check((await api("GET", "/api/billing/receipt/order_asha01")).status === 401, "visitors can't open receipts");
  check((await api("GET", "/api/admin/receipt/order_ravi01", undefined, asha)).status === 401, "clients can't use the admin receipt link");
  check(/Ravi/.test((await api("GET", "/api/admin/receipt/order_ravi01", undefined, undefined, admin)).text), "the admin opens any client's receipt");
  const payments = await api("GET", "/api/admin/payments", undefined, undefined, admin);
  check(payments.json.invoicesReady === true && payments.json.payments.some((p) => p.invoiceNo === "MF/2026-27/0002"), "the Payments page gets invoice numbers");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  if (mayfly.exitCode == null) {
    const exited = new Promise((resolve) => mayfly.once("exit", resolve));
    mayfly.kill("SIGTERM");
    await exited;
  }
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
console.log(`\n${passed} passed`);

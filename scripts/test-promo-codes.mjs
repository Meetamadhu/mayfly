/**
 * Promo codes over HTTP against a mock Razorpay API: only the admin makes codes; a client's discount is worked out on
 * the server and the Razorpay order is made for the discounted amount (the browser can't set the price); payment
 * adds the full credit, once, by Checkout or webhook; revenue, the receipt and the GST invoice use the amount paid;
 * each account uses a code once; the last use can't be taken twice; free-credit codes add credit without a payment;
 * members, visitors and the server's own ledger can't use codes; guessing is slowed down.
 * Run: npm run build && node scripts/test-promo-codes.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13071/13072.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13071;
const RZP_PORT = 13072;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");
// Test values made up for this run, not real Razorpay keys.
const RZP_KEY = "rzp_test_mayflypromotest";
const RZP_SECRET = randomBytes(16).toString("hex");
const RZP_WEBHOOK = randomBytes(16).toString("hex");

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
const sign = (secret, message) => createHmac("sha256", secret).update(message).digest("hex");

// ---- mock Razorpay: remembers the amount of each order it made ----
const rzpOrders = new Map();
let orderSeq = 0;
const rzp = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (req.headers.authorization !== `Basic ${Buffer.from(`${RZP_KEY}:${RZP_SECRET}`).toString("base64")}`) return send(401, { error: { description: "Authentication failed" } });
    if (req.method === "POST" && req.url === "/v1/orders") {
      orderSeq += 1;
      const id = `order_PROMO${String(orderSeq).padStart(8, "0")}`;
      rzpOrders.set(id, body);
      return send(200, { id, entity: "order", amount: body.amount, currency: body.currency, status: "created" });
    }
    send(404, { error: { description: "mock miss" } });
  });
});
await new Promise((resolve) => rzp.listen(RZP_PORT, "127.0.0.1", resolve));

const now = new Date().toISOString();
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
  { id: "u-neha", name: "Neha", email: "neha@third.com", createdAt: now },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
];
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users }));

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
    RAZORPAY_KEY_ID: RZP_KEY,
    RAZORPAY_KEY_SECRET: RZP_SECRET,
    RAZORPAY_WEBHOOK_SECRET: RZP_WEBHOOK,
    RAZORPAY_API_URL: `http://127.0.0.1:${RZP_PORT}`,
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
  return { status: res.status, json, text };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const asha = sessionCookie("u-asha");
const ravi = sessionCookie("u-ravi");
const neha = sessionCookie("u-neha");
const pay = (orderId, n) => {
  const paymentId = `pay_PROMO${String(n).padStart(8, "0")}`;
  return { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(RZP_SECRET, `${orderId}|${paymentId}`) };
};
async function razorpayWebhook(orderId, paymentId) {
  const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: paymentId, order_id: orderId } } } });
  const res = await fetch(`${BASE}/api/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": sign(RZP_WEBHOOK, raw) }, body: raw });
  return res.json();
}

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }

  // ---- admin makes codes ----
  check((await api("POST", "/api/admin/promo-codes", { code: "HACK50", kind: "percent", value: 50 }, asha)).status === 401, "a client can't make promo codes");
  check((await api("GET", "/api/admin/promo-codes", undefined, asha)).status === 401, "a client can't list promo codes");
  check((await api("POST", "/api/admin/promo-codes", { code: "BIG", kind: "percent", value: 95 }, undefined, admin)).status === 400, "bad codes are refused");
  const made = await api("POST", "/api/admin/promo-codes", { code: "pilot20", kind: "percent", value: 20, maxUses: 2, note: "Pilot" }, undefined, admin);
  check(made.status === 201 && made.json.codes[0].code === "PILOT20" && made.json.codes[0].status === "active", "the admin makes a 20% code with two uses", made.json);
  check((await api("POST", "/api/admin/promo-codes", { code: "FREE300", kind: "credit", value: 300 }, undefined, admin)).status === 201, "and a ₹300 free-credit code");
  check((await api("POST", "/api/admin/promo-codes", { code: "PILOT20", kind: "credit", value: 1 }, undefined, admin)).status === 400, "codes are unique");

  // ---- quotes ----
  const q = await api("POST", "/api/billing/promo", { code: "pilot20", amount: 1000 }, asha);
  check(q.status === 200 && q.json.kind === "percent" && q.json.off === 200 && q.json.pay === 800 && q.json.credit === 1000, "a client sees 20% off ₹1,000: pay ₹800, get ₹1,000", q.json);
  check((await api("POST", "/api/billing/promo", { code: "NOPE", amount: 1000 }, asha)).status === 400, "an unknown code is refused");
  check((await api("POST", "/api/billing/promo", { code: "PILOT20", amount: 1000 })).status === 401, "visitors can't check codes");
  check((await api("POST", "/api/billing/promo", { code: "PILOT20", amount: 1000 }, sessionCookie("u-mem"))).status === 403, "team members can't use codes");
  check((await api("POST", "/api/billing/promo", { code: "PILOT20", amount: 1000 }, undefined, admin)).status === 400, "the server's own ledger can't use codes");
  check((await api("POST", "/api/billing/promo", { code: "PILOT20", amount: 1000 }, asha, { origin: "https://evil.example" })).status === 403, "codes must be applied from this site");

  // ---- paying with a discount ----
  const forged = await api("POST", "/api/billing/orders", { amount: 1000, promo: "PILOT20", pay: 1, credit: 50000 }, asha);
  const orderA = forged.json.checkout.orderId;
  check(forged.status === 200 && forged.json.checkout.amount === 80000 && rzpOrders.get(orderA).amount === 80000, "Razorpay's order is for ₹800, whatever the browser sends", forged.json);
  check(rzpOrders.get(orderA).notes.promo === "PILOT20", "the Razorpay order notes the code");
  // Retry: a second checkout moves the hold; the first order loses its discount.
  const retry = await api("POST", "/api/billing/orders", { amount: 1000, promo: "PILOT20" }, asha);
  const orderB = retry.json.checkout.orderId;
  check(retry.status === 200 && retry.json.checkout.amount === 80000, "trying again after cancelling still gets the discount");
  const list = await api("GET", "/api/admin/promo-codes", undefined, undefined, admin);
  check(list.json.codes.find((c) => c.code === "PILOT20").held === 1, "the account holds one use, not two", list.json.codes);

  const verify = await api("POST", "/api/billing/verify", pay(orderB, 1), asha);
  check(verify.status === 200 && verify.json.added === 1000 && verify.json.credit === 1000 && verify.json.paid === 800, "paying ₹800 adds ₹1,000 credit", verify.json);
  const hook = await razorpayWebhook(orderB, "pay_PROMO00000001");
  check(hook.credited === false, "the webhook for the same payment adds nothing more");
  const shown = verify.json.orders.find((o) => o.id === orderB);
  const receipt = await api("GET", `/api/billing/receipt/${orderB}`, undefined, asha);
  check(shown.amount === 800 && shown.credit === 1000 && shown.promo === "PILOT20" && /Promo code PILOT20<\/td><td class="n">-₹200\.00/.test(receipt.text) && /Amount paid<\/td><td class="n">₹800\.00/.test(receipt.text), "Billing and the receipt show ₹800 paid with the code", shown);
  // The abandoned first order, if paid anyway, adds only what was paid.
  const stale = await api("POST", "/api/billing/verify", pay(orderA, 2), asha);
  check(stale.status === 200 && stale.json.added === 800 && stale.json.credit === 1800, "the abandoned order paid later adds only the ₹800 paid, not a second discount", stale.json);

  const again = await api("POST", "/api/billing/orders", { amount: 1000, promo: "PILOT20" }, asha);
  check(again.status === 400 && /already used/.test(again.json.error), "an account can't use a code twice", again.json);
  const adm = await api("POST", "/api/billing/orders", { amount: 500, promo: "PILOT20" }, sessionCookie("u-adm"));
  check(adm.status === 400, "nor can its team admin on the same account");
  check((await api("POST", "/api/billing/orders", { purpose: "plan", plan: "payg", promo: "PILOT20" }, ravi)).status === 400, "codes don't apply to the plan start payment");

  // ---- the last use can't be taken twice ----
  const [r1, r2] = await Promise.all([
    api("POST", "/api/billing/orders", { amount: 2000, promo: "PILOT20" }, ravi),
    api("POST", "/api/billing/orders", { amount: 2000, promo: "PILOT20" }, neha),
  ]);
  const wins = [r1, r2].filter((r) => r.status === 200);
  check(wins.length === 1 && [r1, r2].some((r) => r.status === 409 || r.status === 400), "two clients racing for the last use: only one gets it", [r1.json, r2.json]);
  // Asked by whichever client lost the race (either may win it).
  const loser = r1.status === 200 ? neha : ravi;
  const full = await api("POST", "/api/billing/promo", { code: "PILOT20", amount: 1000 }, loser);
  check(full.status === 400, "the code is full while that checkout is open", full.json);

  // ---- revenue and invoices use the amount paid ----
  const revenue = await api("GET", "/api/admin/revenue?test=1", undefined, undefined, admin);
  const rev = revenue.json.revenue ?? revenue.json;
  check(revenue.status === 200 && rev.total === 1600 && rev.creditUnused === 1800, "revenue counts the ₹1,600 actually paid; ₹1,800 credit is unused", rev);
  const seller = { sellerName: "Madhu Tech", address: "Technopark\nThiruvananthapuram", gstin: "32ABCDE1234F1Z5", sac: "998315", mode: "inclusive", prefix: "MF" };
  check((await api("PUT", "/api/admin/invoice-settings", seller, undefined, admin)).status === 200, "the admin turns on invoices");
  const invoice = await api("GET", `/api/billing/invoice/${orderB}`, undefined, asha);
  check(invoice.status === 200 && /₹800\.00/.test(invoice.text) && /₹200 off with promo code PILOT20/.test(invoice.text) && !/₹1,000\.00/.test(invoice.text), "the invoice is for ₹800 and names the discount", invoice.text.length);

  // ---- free credit ----
  check((await api("POST", "/api/billing/orders", { amount: 1000, promo: "FREE300" }, neha)).status === 400, "a free-credit code isn't a discount");
  const redeem = await api("POST", "/api/billing/promo/redeem", { code: "free300" }, neha);
  check(redeem.status === 200 && redeem.json.added === 300, "a client redeems ₹300 free credit", redeem.json);
  const nehaBilling = await api("GET", "/api/billing", undefined, neha);
  check(nehaBilling.json.credit === 300 && nehaBilling.json.orders.filter((order) => order.status === "paid").length === 0, "the credit is there, with no payment or invoice", nehaBilling.json);
  check((await api("POST", "/api/billing/promo/redeem", { code: "FREE300" }, neha)).status === 400, "free credit is redeemed once per account");
  check((await api("POST", "/api/billing/promo/redeem", { code: "PILOT20" }, sessionCookie("u-adm"))).status === 400, "a discount code can't be redeemed as free credit");
  const team = await api("GET", "/api/admin/activity", undefined, undefined, admin);
  check(JSON.stringify(team.json).includes("₹300 free credit from promo code FREE300"), "the account log records the free credit");

  // ---- turning off and deleting ----
  check((await api("PATCH", "/api/admin/promo-codes/FREE300", { off: true }, undefined, admin)).status === 200, "the admin turns a code off");
  check((await api("POST", "/api/billing/promo", { code: "FREE300" }, ravi)).status === 400, "a code that's off doesn't work");
  check((await api("DELETE", "/api/admin/promo-codes/FREE300", undefined, undefined, admin)).status === 409, "a used code can't be deleted");
  await api("POST", "/api/admin/promo-codes", { code: "UNUSED1", kind: "credit", value: 5 }, undefined, admin);
  check((await api("DELETE", "/api/admin/promo-codes/UNUSED1", undefined, undefined, admin)).status === 200, "an unused code can be deleted");

  // ---- guessing is slowed down ----
  let limited = false;
  for (let i = 0; i < 12; i += 1) {
    const r = await api("POST", "/api/billing/promo", { code: `GUESS${i}X`, amount: 1000 }, ravi);
    if (r.status === 429) limited = true;
  }
  check(limited, "after 10 wrong codes an account has to wait");

  const saved = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));
  check(saved.promoCodes.find((c) => c.code === "PILOT20").uses.filter((u) => u.status === "used").length === 1, "the state file records one paid use of PILOT20");

  console.log(`\n${passed} promo code checks passed`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  mayfly.kill("SIGTERM");
  rzp.close();
  await sleep(200);
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

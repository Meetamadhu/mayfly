/**
 * The audit's low findings: a refund takes back the credit it bought (once, in proportion), unpaid orders are kept
 * long enough for a late webhook, the admin token form locks an address out after 10 wrong tokens, sign-up says
 * "already has an account" only a few times per address, and TRUST_PROXY accepts a proxy count.
 * Run: npm run build && tsx scripts/test-low-findings.ts
 * Uses ./data (JSON state) and deletes it afterwards, and port 13062.
 */
import { createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import * as billing from "../src/lib/billing";
import { trustProxySetting } from "../server/lib/trust-proxy";

const root = path.resolve(__dirname, "..");
const PORT = 13062;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const WEBHOOK = "whsec-low-findings";
const stateFile = path.join(root, "data", "state.json");

let passed = 0;
function check(cond: unknown, message: string, detail?: unknown) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

async function main() {
  // ---- the billing and proxy helpers on their own ----

  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-12-16T10:00:00Z");
  const order = (id: string, extra: Partial<billing.BillingOrder> = {}): billing.BillingOrder => ({
    id,
    amount: 1000,
    status: "created",
    mode: "test",
    purpose: "credit",
    createdAt: new Date(now).toISOString(),
    ...extra,
  });
  {
    let b = billing.addOrder(undefined, { ...order("order_old0000001"), createdAt: new Date(now - 8 * day).toISOString() }, now - 8 * day);
    b = billing.addOrder(b, { ...order("order_week000001"), createdAt: new Date(now - 6 * day).toISOString() }, now - 6 * day);
    b = billing.addOrder(b, order("order_new0000001"), now);
    const ids = b.orders.map((o) => o.id);
    check(ids.includes("order_week000001") && !ids.includes("order_old0000001"), "unpaid orders are kept for 7 days, not 1", ids);
    const paid = billing.markPaid(b, "order_week000001", "pay_late00000001", now);
    check(paid.credited && paid.billing.credited === 1000, "a payment confirmed 6 days later is still credited", paid.billing);
  }
  {
    // ₹1,000 paid with a promo that gave ₹1,250 of credit.
    let b = billing.addOrder(undefined, order("order_promo00001", { credit: 1250, promo: "WELCOME25", discount: 250 }), now);
    b = billing.markPaid(b, "order_promo00001", "pay_promo0000001", now).billing;
    check(b.credited === 1250, "the promo order added ₹1,250 of credit", b.credited);
    const part = billing.markRefunded(b, { refundId: "rfnd_part0000001", paymentId: "pay_promo0000001", orderId: null, amount: 400 }, now);
    check(part.changed && part.credit === 500 && part.billing.credited === 750, "a ₹400 partial refund takes back the same share of credit (₹500)", part);
    const again = billing.markRefunded(part.billing, { refundId: "rfnd_part0000001", paymentId: "pay_promo0000001", orderId: null, amount: 400 }, now);
    check(!again.changed && again.billing.credited === 750, "the same refund reported twice changes nothing", again.billing.credited);
    const rest = billing.markRefunded(part.billing, { refundId: "rfnd_rest0000001", paymentId: "pay_promo0000001", orderId: null, amount: 9999 }, now);
    check(rest.changed && rest.billing.credited === 0 && (rest.order?.refunds ?? []).reduce((sum, r) => sum + r.amount, 0) === 1000, "the rest of the refund takes back the rest, never more than the order gave", rest.order);
    const unknown = billing.markRefunded(b, { refundId: "rfnd_none0000001", paymentId: "pay_other0000001", orderId: "order_other00001", amount: 10 }, now);
    check(!unknown.known && unknown.billing === b, "a refund of a payment Mayfly doesn't know is ignored");
    const saved = billing.asBilling(JSON.parse(JSON.stringify(rest.billing)));
    check(saved?.orders[0].refunds?.length === 2, "refunds are kept when billing is saved and loaded", saved?.orders[0]);
  }
  {
    const hook = (event: string, refund: Record<string, unknown>) => ({ event, payload: { refund: { entity: refund }, payment: { entity: { id: "pay_x000000001", order_id: "order_x00000001" } } } });
    const read = billing.refundFromWebhook(hook("refund.processed", { id: "rfnd_x000000001", payment_id: "pay_x000000001", amount: 50050, currency: "INR" }));
    check(read && read.amount === 500.5 && read.orderId === "order_x00000001", "refund.processed is read in rupees from paise", read);
    check(billing.refundFromWebhook(hook("refund.created", { id: "rfnd_x000000001", payment_id: "pay_x000000001", amount: 100 })) === null, "other refund events are ignored");
    check(billing.refundFromWebhook(hook("refund.processed", { id: "rfnd_x000000001", payment_id: "pay_x000000001", amount: -5 })) === null, "a bad amount is ignored");
  }
  check(trustProxySetting("loopback") === "loopback" && trustProxySetting("2") === 2, "TRUST_PROXY takes loopback or a proxy count");
  check(trustProxySetting("") === null && trustProxySetting("true") === null && trustProxySetting("9") === null, "anything else trusts no proxy");

  // ---- against the built server ----
  await rm(path.join(root, "data"), { recursive: true, force: true });
  await mkdir(path.join(root, "data"), { recursive: true });
  const paidAt = new Date().toISOString();
  await writeFile(
    stateFile,
    JSON.stringify({
      environments: [],
      users: [{ id: "user-asha", email: "asha@client.com", name: "Asha", createdAt: paidAt }],
      accounts: {
        "user-asha": {
          plan: { id: "payg", since: paidAt, demo: false },
          billing: {
            credited: 2000,
            spent: 100,
            warnBelow: 0,
            orders: [{ id: "order_asha000001", amount: 2000, status: "paid", mode: "test", purpose: "credit", createdAt: paidAt, paidAt, paymentId: "pay_asha00000001" }],
          },
        },
      },
    }),
  );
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
      MAYFLY_SESSION_SECRET: randomBytes(24).toString("hex"),
      RAZORPAY_KEY_ID: "rzp_test_lowfindings",
      RAZORPAY_KEY_SECRET: "low-findings-secret",
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK,
      TRUST_PROXY: "loopback",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (chunk) => (log += chunk));
  mayfly.stderr.on("data", (chunk) => (log += chunk));

  async function post(url: string, body: unknown, { from = "198.51.100.1", headers = {} as Record<string, string> } = {}) {
    const res = await fetch(BASE + url, {
      method: "POST",
      headers: { origin: BASE, "content-type": "application/json", "x-forwarded-for": from, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {}
    return { status: res.status, json };
  }

  try {
    for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
      if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
      await sleep(100);
    }

    // Refund webhook.
    const body = JSON.stringify({
      event: "refund.processed",
      payload: {
        refund: { entity: { id: "rfnd_asha00000001", payment_id: "pay_asha00000001", amount: 50000, currency: "INR" } },
        payment: { entity: { id: "pay_asha00000001", order_id: "order_asha000001" } },
      },
    });
    const signature = createHmac("sha256", WEBHOOK).update(body).digest("hex");
    const unsigned = await post("/api/webhooks/razorpay", body, { headers: { "x-razorpay-signature": "0".repeat(64) } });
    check(unsigned.status === 400 || unsigned.status === 401, "an unsigned refund webhook is refused", unsigned);
    const refunded = await post("/api/webhooks/razorpay", body, { headers: { "x-razorpay-signature": signature } });
    check(refunded.status === 200 && refunded.json?.refunded === true, "a signed refund.processed webhook is accepted", refunded.json);
    const twice = await post("/api/webhooks/razorpay", body, { headers: { "x-razorpay-signature": signature } });
    check(twice.json?.refunded === false && twice.json?.known === true, "Razorpay sending it again changes nothing", twice.json);
    const state = JSON.parse(await readFile(stateFile, "utf8"));
    const ledger = state.accounts["user-asha"];
    check(ledger.billing.credited === 1500, "₹500 of the ₹2,000 payment refunded takes ₹500 of credit back", ledger.billing);
    check((state.accountLog ?? []).some((e: { kind: string; accountId: string }) => e.kind === "credit_refunded" && e.accountId === "user-asha"), "the account log notes the refund", state.accountLog);

    // Admin token lockout.
    for (let i = 0; i < 10; i += 1) {
      const wrong = await post("/api/admin/session", { token: `wrong-${i}` }, { from: "203.0.113.50" });
      if (wrong.status !== 401) throw new Error(`wrong token ${i} → ${wrong.status}`);
    }
    const locked = await post("/api/admin/session", { token: ADMIN }, { from: "203.0.113.50" });
    check(locked.status === 429 && locked.json?.code === "token_locked", "after 10 wrong tokens, that address is locked out, even with the right one", locked);
    const other = await post("/api/admin/session", { token: ADMIN }, { from: "203.0.113.51" });
    check(other.status === 200, "another address still signs in with the right token", other);

    // "Already has an account" is answered a few times per address.
    const made = await post("/api/auth/signup", { email: "ravi@client.com", password: "a-long-right-password-1" }, { from: "203.0.113.60" });
    check(made.status === 201, "a new account can be made", made.json);
    const answers: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      answers.push((await post("/api/auth/signup", { email: "ravi@client.com", password: "a-long-right-password-1" }, { from: "203.0.113.61" })).status);
    }
    check(answers.slice(0, 5).every((code) => code === 409) && answers[5] === 429, "one address hears 'already has an account' 5 times, then 'too many tries'", answers);
    const elsewhere = await post("/api/auth/signup", { email: "ravi@client.com", password: "a-long-right-password-1" }, { from: "203.0.113.62" });
    check(elsewhere.status === 409 && elsewhere.json?.code === "exists", "someone else still gets the helpful answer", elsewhere.json);

    console.log(`\n${passed} checks passed`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error(log.slice(-3000));
    process.exitCode = 1;
  } finally {
    mayfly.kill();
    await sleep(200);
    await rm(path.join(root, "data"), { recursive: true, force: true });
  }
}

void main();

/**
 * Plan and prepaid credit per account (user accounts, step 3), end to end against a mock Razorpay API, a mock
 * GitHub API and signed webhooks: each signed-in user pays into their own credit, an order is credited to the account
 * that started it (Checkout or the webhook), one user can't confirm another's order, a user's changes must come from
 * this site, plan limits and credit are checked against the account that owns the repository, users can't give
 * themselves Enterprise. The admin account can see the server ledger, and cannot start a payment.
 * Run: npm run build && node scripts/test-account-billing.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13032/18789/18790.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateFile = path.join(root, "data", "state.json");
const MOCK_PORT = 18789;
const RZP_PORT = 18790;
const PORT = 13032;
const BASE = `http://127.0.0.1:${PORT}`;
const GH_TOKEN = randomBytes(12).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const SECRET = randomBytes(16).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");
// Test values made up for this run, not real Razorpay keys.
const RZP_KEY = "rzp_test_mayflytestkey2";
const RZP_SECRET = randomBytes(16).toString("hex");
const RZP_WEBHOOK = randomBytes(16).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

// ---- mock GitHub ----
const posted = [];
const mock = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const url = new URL(req.url || "/", "http://x");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (!(req.headers.authorization || "").includes(GH_TOKEN)) return send(401, { message: "Bad credentials" });
    if (req.method === "GET" && url.pathname === "/user") return send(200, { login: "mayfly-bot" });
    const pull = /^\/repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(url.pathname);
    if (req.method === "GET" && pull) return send(200, { number: Number(pull[1]), head: { sha: "c".repeat(40), ref: `feat/${pull[1]}` } });
    if (req.method === "GET" && /\/issues\/\d+\/comments$/.test(url.pathname)) return send(200, []);
    const issue = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(url.pathname);
    if (req.method === "POST" && issue) {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      posted.push({ repo: issue[1], pr: Number(issue[2]), body: String(body.body ?? "") });
      return send(201, { id: posted.length + 100 });
    }
    if (req.method === "PATCH") return send(200, {});
    if (req.method === "POST" && url.pathname.includes("/statuses/")) return send(201, {});
    send(404, { message: `mock miss ${req.method} ${url.pathname}` });
  });
});
await new Promise((resolve) => mock.listen(MOCK_PORT, "127.0.0.1", resolve));

// ---- mock Razorpay ----
const rzpCalls = [];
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
    rzpCalls.push({ method: req.method, path: req.url, auth: req.headers.authorization, body });
    if (req.headers.authorization !== `Basic ${Buffer.from(`${RZP_KEY}:${RZP_SECRET}`).toString("base64")}`) return send(401, { error: { description: "Authentication failed" } });
    if (req.method === "POST" && req.url === "/v1/orders") {
      if (body.amount === 77700) return send(401, { error: { description: "Authentication failed" } });
      orderSeq += 1;
      return send(200, { id: `order_MOCK${String(orderSeq).padStart(8, "0")}`, entity: "order", amount: body.amount, currency: body.currency, status: "created" });
    }
    send(404, { error: { description: "mock miss" } });
  });
});
await new Promise((resolve) => rzp.listen(RZP_PORT, "127.0.0.1", resolve));

const sign = (secret, message) => createHmac("sha256", secret).update(message).digest("hex");

// ---- Mayfly ----
let log = "";
let mayfly = null;
async function startMayfly() {
  log = "";
  mayfly = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGODB_URI: " ",
      PREVIEW_RUNTIME: "process",
      PREVIEW_BASE_URL: BASE,
      DEMO_PREVIEW: "acme/demo#1",
      PREVIEW_REPOS: "",
      // Long enough that each sample charges at least a paisa (charges are rounded to paise per sample).
      REAPER_INTERVAL_MS: "12000",
      MAYFLY_ADMIN_TOKEN: ADMIN,
      MAYFLY_SESSION_SECRET: SESSION_SECRET,
      GITHUB_TOKEN: GH_TOKEN,
      GITHUB_API_URL: `http://127.0.0.1:${MOCK_PORT}`,
      GITHUB_WEBHOOK_SECRET: SECRET,
      RAZORPAY_KEY_ID: RZP_KEY,
      RAZORPAY_KEY_SECRET: RZP_SECRET,
      RAZORPAY_WEBHOOK_SECRET: RZP_WEBHOOK,
      RAZORPAY_API_URL: `http://127.0.0.1:${RZP_PORT}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (c) => (log += c));
  mayfly.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 100; i += 1) {
    if (/Mayfly ready/.test(log)) return;
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  throw new Error(`Mayfly did not start:\n${log}`);
}
async function stopMayfly() {
  if (!mayfly || mayfly.exitCode != null) return;
  const exited = new Promise((resolve) => mayfly.once("exit", resolve));
  mayfly.kill("SIGTERM");
  await exited;
}

const admin = { authorization: `Bearer ${ADMIN}`, origin: BASE };
async function api(method, url, body, headers = admin) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}
async function webhook(action, repo, pr) {
  const payload = JSON.stringify({
    action,
    repository: { full_name: repo },
    pull_request: { number: pr, merged: false, labels: [], user: { login: `dev${pr}` }, head: { sha: "a".repeat(40), ref: `feature/${pr}`, repo: { full_name: repo } } },
  });
  const res = await fetch(`${BASE}/api/webhooks/github`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": "pull_request",
      "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(payload).digest("hex")}`,
    },
    body: payload,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
async function live(repo, pr) {
  const { json } = await api("GET", "/api/environments");
  return json.environments.find((e) => e.repository === repo && e.prNumber === pr && e.status !== "destroyed");
}
async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${what}\n${log.slice(-2000)}`);
}
const ready = (repo, pr) => waitFor(async () => (await live(repo, pr))?.status === "ready", `${repo}#${pr} to be ready`);
async function close(repo, pr) {
  await webhook("closed", repo, pr);
  await waitFor(async () => !(await live(repo, pr)), `${repo}#${pr} to be removed`);
}
const setPlan = (plan, headers) => api("POST", "/api/plan", { plan }, headers);


// A user session cookie, made the way Mayfly makes them (src/lib/accounts.ts).
function userSession(id) {
  const key = createHash("sha256").update(`mayfly-user-session:${SESSION_SECRET}`).digest();
  const payload = `${id}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `mayfly_user=${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}
const asha = { cookie: userSession("user-asha"), origin: BASE };
const ravi = { cookie: userSession("user-ravi"), origin: BASE };
const owner = { cookie: userSession("user-owner"), origin: BASE };
const now = new Date().toISOString();

await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.dirname(stateFile), { recursive: true });
await writeFile(
  stateFile,
  JSON.stringify({
    environments: [],
    plan: { id: "payg", since: now, demo: false },
    users: [
      { id: "user-asha", name: "Asha", email: "asha@example.com", createdAt: now },
      { id: "user-ravi", name: "Ravi", email: "ravi@example.com", createdAt: now },
      { id: "user-owner", name: "Owner", email: "owner@example.com", createdAt: now },
    ],
    repoOwners: { "acme/web": "user-asha", "ravi/app": "user-ravi" },
    accounts: { "user-asha": { plan: { id: "payg", since: now, demo: false } } },
  }),
);
try {
  await startMayfly();

  // ---- each account sees its own credit ----
  const a0 = await api("GET", "/api/billing", undefined, asha);
  check(a0.status === 200 && a0.json.account === "user" && a0.json.plan === "payg" && a0.json.credit === 0, "a signed-in user sees their own plan and credit", a0.json);
  const r0 = await api("GET", "/api/billing", undefined, ravi);
  check(r0.status === 200 && r0.json.plan === "sandbox", "another user starts on the Sandbox", r0.json);
  const s0 = await api("GET", "/api/billing");
  check(s0.status === 200 && s0.json.account === "server" && s0.json.plan === "payg", "an admin still sees the server's own plan and credit", s0.json);
  check((await api("POST", "/api/billing/orders", { amount: 500 })).status === 403, "the admin account can't start a payment");
  check((await api("GET", "/api/billing", undefined, {})).status === 401, "visitors get nothing");

  // ---- Asha adds ₹500 through Checkout ----
  check((await api("POST", "/api/billing/orders", { amount: 500 }, { cookie: asha.cookie, origin: "https://evil.example" })).status === 403, "a user's change from another site is refused");
  const order = await api("POST", "/api/billing/orders", { amount: 500 }, asha);
  check(order.status === 200 && order.json.checkout.amount === 50000, "Asha starts a ₹500 order", order.json);
  const orderId = order.json.checkout.orderId;
  const paymentId = "pay_ASHA00000001";
  const signature = sign(RZP_SECRET, `${orderId}|${paymentId}`);
  const stolen = await api("POST", "/api/billing/verify", { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }, ravi);
  check(stolen.status === 404, "Ravi can't confirm Asha's order", stolen.json);
  const paid = await api("POST", "/api/billing/verify", { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }, asha);
  check(paid.status === 200 && paid.json.added === 500 && paid.json.credit === 500, "Asha's payment adds ₹500 to Asha's credit", paid.json);
  check((await api("GET", "/api/billing")).json.credit === 0, "the server's credit is untouched");
  check((await api("GET", "/api/billing", undefined, ravi)).json.credit === 0, "Ravi's credit is untouched");
  const receipt = await api("GET", `/api/billing/receipt/${orderId}`, undefined, asha);
  check(receipt.status === 200 && receipt.text.includes("500"), "Asha can download her receipt");
  check((await api("GET", `/api/billing/receipt/${orderId}`, undefined, ravi)).status === 404, "Ravi can't");

  // ---- Ravi starts Pay as you go; the signed webhook credits Ravi ----
  const plan = await api("POST", "/api/billing/orders", { purpose: "plan", plan: "payg" }, ravi);
  check(plan.status === 200 && plan.json.planId === "payg", "Ravi starts Pay as you go with a payment", plan.json);
  const hookBody = JSON.stringify({ event: "order.paid", payload: { payment: { entity: { id: "pay_RAVI00000001", order_id: plan.json.checkout.orderId, status: "captured" } }, order: { entity: { id: plan.json.checkout.orderId, status: "paid" } } } });
  const hook = await fetch(`${BASE}/api/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": sign(RZP_WEBHOOK, hookBody) }, body: hookBody });
  const hookJson = await hook.json();
  check(hook.status === 200 && hookJson.credited, "the webhook confirms Ravi's payment", hookJson);
  const r1 = (await api("GET", "/api/billing", undefined, ravi)).json;
  check(r1.plan === "payg" && r1.credit === 1, "Ravi is on Pay as you go with the starting credit", r1);
  check((await api("GET", "/api/billing")).json.credit === 0 && (await api("GET", "/api/billing", undefined, asha)).json.credit === 500, "nobody else's credit changed");

  // ---- plans ----
  const ent = await api("POST", "/api/plan", { plan: "enterprise" }, asha);
  check(ent.status === 403 && ent.json.code === "contact_us", "a user can't give themselves Enterprise", ent.json);
  const sb = await api("POST", "/api/plan", { plan: "sandbox" }, ravi);
  check(sb.status === 200 && sb.json.current.id === "sandbox" && sb.json.account === "user", "a user can move their own account to the Sandbox", sb.json);
  check((await api("GET", "/api/plan")).json.current.id === "payg", "the server's plan didn't change");
  check((await api("GET", "/api/plan", undefined, { cookie: asha.cookie })).json.current.id === "payg", "GET /api/plan shows a user their own plan");

  // ---- Payments (every account's) are for admins only ----
  check((await api("GET", "/api/admin/payments", undefined, { cookie: asha.cookie })).status === 401, "a signed-in user can't open the admins' Payments list");
  const allPayments = await api("GET", "/api/admin/payments");
  check(allPayments.status === 200 && Array.isArray(allPayments.json.payments) && allPayments.json.payments.every((p) => typeof p.account === "string" && p.receipt), "an admin sees every payment with whose it was and its receipt", allPayments.json);

  // ---- previews use the owner's plan and credit ----
  const mine = await webhook("opened", "acme/web", 1);
  check(mine.status === 200 && mine.json.ok, "Asha's repository builds on her credit", mine.json);
  const server = await webhook("opened", "other/app", 2);
  check(server.status === 409 && server.json.code === "plan_cap", "a repository nobody owns uses the server's empty credit and waits", server.json);
  await ready("acme/web", 1);
  const envs = (await api("GET", "/api/environments", undefined, { cookie: asha.cookie })).json.environments.map((e) => e.repository);
  check(envs.length === 2 && envs.includes("acme/web") && envs.includes("owner/mayfly") && !envs.includes("acme/demo") && !envs.includes("other/app"), "Asha's board shows her preview and the demo (by its public name), nobody else's", envs);
  await waitFor(async () => (await api("GET", "/api/billing", undefined, asha)).json.spent > 0, "Asha's awake time to be charged", 60000);
  check((await api("GET", "/api/billing")).json.spent === 0, "awake time on Asha's preview comes off Asha's credit, not the server's");
  await close("acme/web", 1);

  // ---- moving the server's own plan, credit and payments to an account (from before accounts) ----
  const listed = await api("GET", "/api/admin/accounts");
  check(listed.json.server && listed.json.server.plan === "Pay as you go", "Admin → Accounts shows what the server's own ledger holds", listed.json.server);
  check((await api("POST", "/api/admin/accounts/user-owner/take-server", {}, owner)).status === 401, "only an admin can move the server's credit");
  const refused = await api("POST", "/api/admin/accounts/user-asha/take-server", {});
  check(refused.status === 409 && refused.json.code === "account_has_billing", "an account with its own payments is refused", refused.json);
  check((await api("POST", "/api/admin/accounts/user-nobody/take-server", {})).status === 404, "an unknown account is refused");
  const moved = await api("POST", "/api/admin/accounts/user-owner/take-server", {});
  check(moved.status === 200 && moved.json.ok && moved.json.plan === "payg", "the server's plan moves to the owner's account", moved.json);
  check(!moved.json.repositories.includes("acme/demo"), "the demo preview's repository stays with the server", moved.json);
  const ownerNow = (await api("GET", "/api/billing", undefined, owner)).json;
  check(ownerNow.plan === "payg" && ownerNow.account === "user", "the owner's account now has the server's plan", ownerNow);
  const owners = (await api("GET", "/api/admin/accounts")).json;
  check(owners.unowned.every((repo) => repo === "acme/demo"), "no other repository is left without an owner", owners.unowned);
  check(owners.server.chosen === false && owners.server.credit === 0, "the server's own ledger starts over", owners.server);

  // An admin can create an account; the person signs in later with that email.
  const made = await api("POST", "/api/admin/accounts", { name: "Meera Iyer", email: " Meera@Example.com " });
  check(made.status === 201 && made.json.user.email === "meera@example.com" && made.json.user.name === "Meera Iyer", "an admin creates an account", made.json);
  check((await api("POST", "/api/admin/accounts", { email: "meera@example.com" })).status === 409, "the same email can't be used twice");
  check((await api("POST", "/api/admin/accounts", { email: "not-an-email" })).status === 400, "a bad email is refused");
  check((await api("POST", "/api/admin/accounts", { email: "x@example.com" }, { cookie: asha.cookie })).status === 401, "a signed-in user can't create accounts");
  const meera = (await api("GET", "/api/admin/accounts")).json.users.find((user) => user.email === "meera@example.com");
  check(meera && meera.name === "Meera Iyer" && !meera.lastSignInAt && meera.plan === "Sandbox", "the new account is listed, on the Sandbox, not signed in yet", meera);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly();
  mock.close();
  rzp.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
console.log(`\n${passed} passed`);

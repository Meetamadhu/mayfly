/**
 * Account overview over HTTP: GET /api/account/overview gives a client their own details, credit, usage and five
 * newest payments (team admins see the team's, members only their details); GET /api/admin/accounts/:id gives the
 * admin one client's full picture. Neither ever includes a password hash.
 * Run: npm run build && node scripts/test-account-overview.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13197.
 */
import { createHash, createHmac, randomBytes, scryptSync } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13197;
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

const now = new Date().toISOString();
const month = now.slice(0, 7);
const salt = randomBytes(16).toString("base64url");
const passwordHash = `scrypt$${salt}$${scryptSync("a long password", salt, 64).toString("base64url")}`;
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now, lastSignInAt: now, passwordHash },
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
  { id: "u-paused", name: "Pia", email: "pia@other.com", createdAt: now, suspendedAt: now },
];
const order = (n) => {
  const at = new Date(Date.now() - (10 - n) * 3600000).toISOString();
  return { id: `order_asha000${n}`, amount: 100 * n, status: "paid", mode: "test", purpose: "credit", createdAt: at, paidAt: at, paymentId: `pay_asha000${n}` };
};
const accounts = {
  "u-asha": {
    plan: { id: "payg", since: now, demo: false },
    monthLimit: 500,
    invoiceTo: { legalName: "Asha Labs", address: "1 Road" },
    billing: {
      credited: 2800,
      spent: 2700,
      warnBelow: 200,
      orders: [
        { ...order(1), refunds: [{ id: "rfnd_asha0001", amount: 50, credit: 50, at: now }] },
        ...[2, 3, 4, 5, 6, 7].map(order),
        { id: "order_unpaid01", amount: 900, status: "created", mode: "test", purpose: "credit", createdAt: now },
      ],
    },
  },
};
const usage = {
  month,
  awakeSeconds: 0,
  asleepSeconds: 0,
  lastSampleAt: now,
  days: {
    [`${month}-01`]: {
      awakeSeconds: 10800,
      asleepSeconds: 0,
      repos: { "asha/web": { awakeSeconds: 7200, asleepSeconds: 0, awakeWeighted: 14400 }, "ravi/app": { awakeSeconds: 3600, asleepSeconds: 0 } },
    },
  },
};
const state = {
  environments: [],
  users,
  accounts,
  usage,
  repoOwners: { "asha/web": "u-asha", "asha/idle": "u-asha", "ravi/app": "u-ravi" },
  accountLog: [{ at: now, accountId: "u-asha", actorId: null, kind: "credit_added", detail: "₹700 credit added" }],
  invoiceSettings: { sellerName: "Test Seller", address: "1 Road", gstin: "32ABCDE1234F1Z5", mode: "inclusive", prefix: "MF", sac: "998315" },
};
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify(state));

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
    RAZORPAY_KEY_ID: "rzp_test_abcdefgh",
    RAZORPAY_KEY_SECRET: "testsecret_" + randomBytes(8).toString("hex"),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (chunk) => (log += chunk));
mayfly.stderr.on("data", (chunk) => (log += chunk));

async function api(url, cookie, extra = {}) {
  const res = await fetch(BASE + url, { redirect: "manual", headers: { origin: BASE, ...(cookie ? { cookie } : {}), ...extra } });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const leaks = (text) => text.includes("scrypt$") || text.includes("passwordHash") || text.includes("rzp_test_");

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }

  check((await api("/api/account/overview")).status === 401, "a visitor gets no overview");
  check((await api("/api/account/overview", undefined, admin)).status === 401, "an admin without a user account gets no overview");

  const mine = await api("/api/account/overview", sessionCookie("u-asha"));
  const b = mine.json?.billing;
  check(mine.status === 200 && mine.json.person.email === "asha@client.com" && mine.json.person.role === "owner" && mine.json.person.teamSize === 2, "the owner sees their details", mine.json);
  check(mine.json.person.signIn.join() === "Password" && !leaks(mine.text), "sign-in methods are named without secrets");
  check(b.credit === 100 && b.credited === 2800 && b.spent === 2700 && b.creditAlert === "low" && b.monthLimit === 500, "the owner sees credit, warning and limit", b);
  check(b.orders.length === 5 && b.orders[0].id === "order_asha0007", "only the five newest payments are listed", b.orders);
  check(b.paid.count === 7 && b.paid.total === 2800 && b.paid.refunded === 50, "totals count every paid order", b.paid);
  check(b.invoiceTo.legalName === "Asha Labs" && b.invoices.ready, "billing details are included");
  check(
    JSON.stringify(b.repositories) === JSON.stringify([{ repository: "asha/idle", previews: 0, awakeHours: 0, cost: 0 }, { repository: "asha/web", previews: 0, awakeHours: 4, cost: 12 }]),
    "usage covers only the owner's repositories",
    b.repositories,
  );

  const teamAdmin = (await api("/api/account/overview", sessionCookie("u-adm"))).json;
  check(teamAdmin.person.role === "admin" && teamAdmin.person.owner.name === "Asha" && teamAdmin.billing.credit === 100, "a team admin sees the team's billing", teamAdmin);
  const member = await api("/api/account/overview", sessionCookie("u-mem"));
  check(member.json.person.role === "member" && member.json.billing === null && !member.text.includes("Asha Labs"), "a team member sees no billing", member.json);
  const ravi = (await api("/api/account/overview", sessionCookie("u-ravi"))).json;
  check(ravi.billing.plan === "sandbox" && ravi.billing.orders.length === 0 && ravi.billing.repositories[0].cost === 0, "a new account is on Sandbox with nothing billed", ravi);

  check((await api("/api/admin/accounts/u-asha", sessionCookie("u-asha"))).status === 401, "clients can't use the admin overview");
  check((await api("/api/admin/accounts/u-asha/usage.csv", sessionCookie("u-asha"))).status === 401, "clients can't use the admin usage export");
  check((await api("/api/admin/accounts/nobody", undefined, admin)).status === 404, "an unknown account is a 404");
  check((await api("/api/admin/accounts/nobody/usage.csv", undefined, admin)).status === 404, "an unknown account's export is a 404");

  const full = await api("/api/admin/accounts/u-asha", undefined, admin);
  check(full.status === 200 && full.json.billing.orders.length === 7 && full.json.billing.orders[6].refunded === 50, "the admin sees every payment", full.json);
  check(full.json.members.length === 2 && full.json.activity[0].by === "Mayfly" && full.json.suspendedAt === null && full.json.separate === null, "the admin sees the team and activity", full.json);
  check(!leaks(full.text), "the admin overview has no secrets");
  const ofMember = (await api("/api/admin/accounts/u-mem", undefined, admin)).json;
  check(ofMember.person.name === "Mem" && ofMember.billing.credit === 100, "for a team member the admin sees the team's billing", ofMember);
  check((await api("/api/admin/accounts/u-paused", undefined, admin)).json.suspendedAt === now, "a paused account says so");
  const csv = await api("/api/admin/accounts/u-asha/usage.csv", undefined, admin);
  check(csv.status === 200 && csv.text.includes("asha/web") && !csv.text.includes("ravi/app"), "the admin export has only that client's usage", csv.text);

  const gated = await api("/admin/accounts/u-asha");
  check(gated.status >= 300 && gated.status < 400 && (gated.headers.get("location") ?? "").includes("/signin?tab=admin"), "the admin page asks visitors to sign in", gated.status);
  const signIn = await fetch(`${BASE}/api/admin/session`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ token: ADMIN }) });
  const adminCookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  check((await api("/admin/accounts/u-asha", adminCookie)).status === 200, "the admin page opens for an admin");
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

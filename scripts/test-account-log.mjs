/**
 * Account activity log over HTTP: invites, joins, role changes, removals, leaving, payments, plan and warning changes
 * are recorded for the client account; the owner and team admins read them on Team, members can't; other clients
 * don't see them; the admin reads every account's.
 * Run: npm run build && node scripts/test-account-log.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13039.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13039;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = randomBytes(24).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const KEY_SECRET = "testsecret_" + randomBytes(8).toString("hex");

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
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
];
const created = (id, amount) => ({ id, amount, status: "created", mode: "test", purpose: "credit", createdAt: now });
const accounts = {
  "u-asha": { plan: { id: "payg", since: now, demo: false }, billing: { credited: 0, spent: 0, warnBelow: 200, orders: [created("order_ashaa1", 1000)] } },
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
    RAZORPAY_KEY_ID: "rzp_test_abcdefgh",
    RAZORPAY_KEY_SECRET: KEY_SECRET,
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
const adm = sessionCookie("u-adm");
const mem = sessionCookie("u-mem");
const sign = (orderId, paymentId) => createHmac("sha256", KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const team = async (cookie = asha) => (await api("GET", "/api/team/activity", undefined, cookie)).json?.entries ?? [];

  check((await team()).length === 0, "a new account's activity starts empty");
  const inv = await api("POST", "/api/team/invites", { email: "new@client.com" }, adm);
  check(inv.status === 201, "a team admin makes an invite");
  let log1 = await team();
  check(log1[0]?.kind === "invite_made" && log1[0].detail === "Invited new@client.com" && log1[0].by === "Adm", "the invite is logged with who made it", log1[0]);

  const inv2 = await api("POST", "/api/team/invites", { email: "gone@client.com" }, asha);
  check((await api("DELETE", `/api/team/invites/${inv2.json.invite.id}`, undefined, asha)).status === 200, "the owner cancels an invite");
  check((await team())[0]?.detail === "Cancelled the invite for gone@client.com", "the cancelled invite is logged");

  const token = new URL(inv.json.link).searchParams.get("token");
  const joined = await api("POST", `/api/team/join/${encodeURIComponent(token)}`, { name: "Neha", password: "a-long-password-1" });
  check(joined.status === 200, "the invited person joins", joined.json);
  check((await team())[0]?.detail === "Neha joined the team" && (await team())[0].by === "Neha", "the join is logged");

  check((await api("POST", "/api/team/members/u-mem/role", { role: "admin" }, asha)).status === 200, "the owner makes a member an admin");
  check((await team())[0]?.kind === "role_changed" && (await team())[0].detail === "Made Mem a team admin", "the role change is logged");
  const count = (await team()).length;
  await api("POST", "/api/team/members/u-mem/role", { role: "admin" }, asha);
  check((await team()).length === count, "setting the same role again isn't logged");
  await api("POST", "/api/team/members/u-mem/role", { role: "member" }, asha);

  check((await api("POST", "/api/team/leave", undefined, mem)).status === 200, "a member leaves");
  check((await team())[0]?.detail === "Mem left the team", "leaving is logged on the owner's account");

  check((await api("DELETE", "/api/team/members/u-adm", undefined, asha)).status === 200, "the owner removes someone");
  check((await team())[0]?.detail === "Removed Adm", "removing someone is logged");

  const verify = await api("POST", "/api/billing/verify", { razorpay_order_id: "order_ashaa1", razorpay_payment_id: "pay_abcdef12", razorpay_signature: sign("order_ashaa1", "pay_abcdef12") }, asha);
  check(verify.status === 200 && verify.json.added === 1000, "a payment adds credit", verify.json);
  check((await team())[0]?.kind === "credit_added" && (await team())[0].detail === "₹1,000 credit added (test)", "the payment is logged", (await team())[0]);
  await api("POST", "/api/billing/verify", { razorpay_order_id: "order_ashaa1", razorpay_payment_id: "pay_abcdef12", razorpay_signature: sign("order_ashaa1", "pay_abcdef12") }, asha);
  check((await team()).filter((e) => e.kind === "credit_added").length === 1, "confirming the same payment twice logs it once");

  check((await api("PATCH", "/api/billing", { warnBelow: 300 }, asha)).status === 200, "the owner changes the low-credit warning");
  check((await team())[0]?.detail === "Low-credit warning set to ₹300", "the warning change is logged");
  check((await api("POST", "/api/plan", { plan: "sandbox" }, asha)).status === 200, "the owner switches to Sandbox");
  check((await team())[0]?.detail === "Plan changed to Sandbox" && (await team())[0].by === "Asha", "the plan change is logged");

  check((await api("GET", "/api/team/activity", undefined, mem)).status === 200 && (await team(mem)).every((e) => !/Asha|Neha/.test(e.detail)), "someone who left sees only their own (empty) account");
  check((await api("GET", "/api/team/activity", undefined, undefined)).status === 401, "visitors can't read activity");
  const neha = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users.find((u) => u.name === "Neha");
  check((await api("GET", "/api/team/activity", undefined, sessionCookie(neha.id))).status === 403, "plain members can't read the team's activity");
  check((await team(ravi)).length === 0, "another client doesn't see this account's activity");

  const all = await api("GET", "/api/admin/activity", undefined, undefined, admin);
  check(all.status === 200 && all.json.entries.length === (await team()).length && all.json.entries.every((e) => e.account === "Asha"), "the admin reads every account's activity with names", all.json.entries.length);
  check((await api("GET", "/api/admin/activity?account=u-ravi", undefined, undefined, admin)).json.entries.length === 0, "the admin can filter by account");
  check((await api("GET", "/api/admin/activity", undefined, asha)).status === 401, "clients can't read the admin activity");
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

/**
 * Low-credit banner over HTTP: GET /api/billing/alert tells the owner (with Add credit), a team admin (with Add
 * credit) and a member (who must ask the owner) when Pay as you go credit is low or used up; Sandbox accounts and
 * accounts above the warning get nothing; the admin also gets how many clients are low; the admin accounts list marks
 * them. Visitors get an empty answer, not an error.
 * Run: npm run build && node scripts/test-credit-alert.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13042.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13042;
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
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
  { id: "u-sand", name: "Sandy", email: "sandy@other.com", createdAt: now },
  { id: "u-rich", name: "Rich", email: "rich@other.com", createdAt: now },
];
const payg = { id: "payg", since: now, demo: false };
const accounts = {
  "u-asha": { plan: payg, billing: { credited: 1000, spent: 880, warnBelow: 200, orders: [] } },
  "u-ravi": { plan: payg, billing: { credited: 500, spent: 512.5, warnBelow: 100, orders: [] } },
  "u-sand": { plan: { id: "sandbox", since: now, demo: false } },
  "u-rich": { plan: payg, billing: { credited: 5000, spent: 10, warnBelow: 200, orders: [] } },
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
const alert = async (cookie, extra) => (await api("GET", "/api/billing/alert", undefined, cookie, extra)).json;

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const owner = await alert(sessionCookie("u-asha"));
  check(owner.ok && owner.account?.level === "low" && owner.account.credit === 120 && owner.account.warnBelow === 200 && owner.account.canAdd === true, "the owner is told credit is low, with Add credit", owner);
  check(owner.lowClients === undefined, "a client isn't told about other clients");
  const teamAdmin = await alert(sessionCookie("u-adm"));
  check(teamAdmin.account?.level === "low" && teamAdmin.account.canAdd === true && !teamAdmin.account.owner, "a team admin sees the team's low credit and can add", teamAdmin);
  const member = await alert(sessionCookie("u-mem"));
  check(member.account?.level === "low" && member.account.canAdd === false && member.account.owner === "Asha", "a member sees it and is told to ask the owner", member);
  const out = await alert(sessionCookie("u-ravi"));
  check(out.account?.level === "out" && out.account.credit === -12.5, "used-up credit is shown as run out", out);
  check((await alert(sessionCookie("u-sand"))).account === null, "Sandbox accounts get no credit warning");
  check((await alert(sessionCookie("u-rich"))).account === null, "accounts above the warning get nothing");
  const visitor = await api("GET", "/api/billing/alert");
  check(visitor.status === 200 && visitor.json.account === null && visitor.json.lowClients === undefined, "visitors get an empty answer, not an error", visitor.json);
  const adminView = await alert(undefined, admin);
  check(adminView.lowClients === 2, "the admin is told how many clients are low or out", adminView);
  const list = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users;
  const mark = (id) => list.find((u) => u.id === id)?.creditAlert;
  check(mark("u-asha") === "low" && mark("u-ravi") === "out" && !mark("u-rich") && !mark("u-sand") && !mark("u-mem"), "the admin accounts list marks low and used-up accounts", list.map((u) => [u.id, u.creditAlert]));

  // Turning the warning off hides "low" but never "out".
  const off = await api("PATCH", "/api/billing", { warnBelow: 0 }, sessionCookie("u-asha"));
  check(off.status === 200 && (await alert(sessionCookie("u-asha"))).account === null, "turning the warning off hides the low-credit banner");
  const offOut = await api("PATCH", "/api/billing", { warnBelow: 0 }, sessionCookie("u-ravi"));
  check(offOut.status === 200 && (await alert(sessionCookie("u-ravi"))).account?.level === "out", "run-out credit still shows with the warning off");
  check((await alert(undefined, admin)).lowClients === 1, "the admin count follows");
  check((await alert(undefined, admin)).account === null, "an unused server ledger (never credited) shows no banner");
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

/**
 * Monthly spending limit over HTTP: the owner sets it on Billing (team admins and members can't); spend is this
 * month's awake time at the Standard rate; once reached, new previews are refused, a visit to a preview shows the
 * limit page instead of waking it, and the banner says so; the admin sets or clears it in Admin → Accounts; every
 * change is logged; the server's own ledger can't take one.
 * Run: npm run build && node scripts/test-spend-limit.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13044.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13044;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = randomBytes(24).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const HOOK = "whsec_" + randomBytes(8).toString("hex");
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

const nowIso = new Date().toISOString();
const today = nowIso.slice(0, 10);
const month = nowIso.slice(0, 7);
const now = "2026-12-01T10:00:00.000Z";
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-other", name: "Other", email: "other@else.com", createdAt: now },
];
const payg = { id: "payg", since: now, demo: false };
// 100 Standard hours this month on Asha's repository = ₹300 at ₹3 an hour.
const hours = 100 * 3600;
const usage = {
  month,
  awakeSeconds: hours,
  asleepSeconds: 0,
  awakeWeighted: hours,
  asleepWeighted: 0,
  lastSampleAt: nowIso,
  days: { [today]: { awakeSeconds: hours, asleepSeconds: 0, awakeWeighted: hours, asleepWeighted: 0, repos: { "asha/web": { awakeSeconds: hours, asleepSeconds: 0, awakeWeighted: hours, asleepWeighted: 0 } } } },
};
const accounts = { "u-asha": { plan: payg, billing: { credited: 5000, spent: 300, warnBelow: 200, orders: [] } } };
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users, accounts, usage, repoOwners: { "asha/web": "u-asha" } }));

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
    PREVIEW_REPOS: "asha/web",
    GITHUB_WEBHOOK_SECRET: HOOK,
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
const adm = sessionCookie("u-adm");
const mem = sessionCookie("u-mem");
const billing = async (cookie = asha) => (await api("GET", "/api/billing", undefined, cookie)).json;
const setLimit = (monthLimit, cookie = asha) => api("PATCH", "/api/billing", { monthLimit }, cookie);

async function webhook(action, repo, pr) {
  const payload = JSON.stringify({
    action,
    repository: { full_name: repo },
    pull_request: { number: pr, merged: false, labels: [], user: { login: `dev${pr}` }, head: { sha: "a".repeat(40), ref: `feature/${pr}`, repo: { full_name: repo } } },
  });
  const res = await fetch(`${BASE}/api/webhooks/github`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-hub-signature-256": `sha256=${createHmac("sha256", HOOK).update(payload).digest("hex")}` },
    body: payload,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
async function live(pr) {
  const { json } = await api("GET", "/api/environments", undefined, undefined, admin);
  return json.environments.find((e) => e.repository === "asha/web" && e.prNumber === pr && e.status !== "destroyed");
}
async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const start = await billing();
  check(start.monthLimit === 0 && start.monthSpend === 300 && start.limitReached === false, "Billing shows no limit and this month's ₹300 spend", start);

  // A preview that starts before the limit is reached.
  await webhook("opened", "asha/web", 1);
  await waitFor(async () => (await live(1))?.status === "ready", "asha/web#1 to be ready");

  check((await setLimit(-5)).status === 400, "a negative limit is refused");
  check((await setLimit(1.5)).status === 400, "a limit must be whole rupees");
  check((await setLimit(1000, adm)).status === 403, "a team admin can't change the limit");
  check((await setLimit(1000, mem)).status === 403, "a member can't change the limit");
  const high = await setLimit(1000);
  check(high.status === 200 && high.json.monthLimit === 1000 && high.json.limitReached === false, "the owner sets ₹1,000", high.json);
  check((await api("GET", "/api/billing/alert", undefined, asha)).json.limit === null, "no banner under the limit");
  const visitOk = await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { "x-mayfly-admin": ADMIN } });
  check(visitOk.status !== 503, "under the limit a visit reaches the preview", visitOk.status);
  // Who may open a client's preview: their signed-in team and the admin; not other clients or visitors.
  check((await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { cookie: asha } })).status === 200, "Asha opens her own preview");
  check((await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { cookie: mem } })).status === 200, "so does a member of her team");
  check((await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { cookie: sessionCookie("u-other") } })).status === 403, "another client can't");
  check((await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual" })).status === 403, "nor can a visitor");

  const low = await setLimit(250);
  check(low.status === 200 && low.json.limitReached === true, "a limit below this month's spend is reached at once", low.json);
  const alert = (await api("GET", "/api/billing/alert", undefined, asha)).json.limit;
  check(alert && alert.limit === 250 && alert.spend === 300 && alert.canChange === true && /^\d{4}-\d{2}-01$/.test(alert.resumesOn), "the owner's banner says the limit is reached", alert);
  const memAlert = (await api("GET", "/api/billing/alert", undefined, mem)).json.limit;
  check(memAlert && memAlert.canChange === false, "a member sees it but can't change it", memAlert);

  const blocked = await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { "x-mayfly-admin": ADMIN } });
  const page = await blocked.text();
  check(blocked.status === 503 && /monthly spending limit of ₹250/.test(page), "a visit shows the limit page instead of waking the preview", blocked.status);
  const refused = await webhook("opened", "asha/web", 2);
  await sleep(500);
  check(!(await live(2)), "new previews don't start over the limit", refused.json);

  const list = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users.find((u) => u.id === "u-asha");
  check(list.monthLimit === 250 && list.monthSpend === 300 && list.limitReached === true, "Admin → Accounts shows the limit reached", list);
  check((await api("POST", "/api/admin/accounts/u-mem/limit", { monthLimit: 100 }, undefined, admin)).status === 400, "a team member's account can't take a limit");
  check((await api("POST", "/api/admin/accounts/u-asha/limit", { monthLimit: 500 }, asha)).status === 401, "clients can't use the admin route");
  const raised = await api("POST", "/api/admin/accounts/u-asha/limit", { monthLimit: 0 }, undefined, admin);
  check(raised.status === 200 && raised.json.reached === false, "the admin turns the limit off", raised.json);
  const back = await fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { "x-mayfly-admin": ADMIN } });
  check(back.status !== 503, "the preview can be visited again", back.status);
  check((await billing()).monthLimit === 0, "Billing shows no limit again");

  check((await api("PATCH", "/api/billing", { monthLimit: 100 }, undefined, { ...admin, origin: BASE })).status === 400, "the server's own ledger can't take a limit");
  check((await api("PATCH", "/api/billing", { warnBelow: 300 }, asha)).json.warnBelow === 300, "the warning amount still saves on its own");

  const lines = (await api("GET", "/api/admin/activity?account=u-asha", undefined, undefined, admin)).json.entries.map((e) => `${e.by}|${e.detail}`);
  for (const line of ["Asha|Monthly spending limit set to ₹1,000", "Asha|Monthly spending limit set to ₹250", "Mayfly|Mayfly turned off the monthly spending limit"]) {
    check(lines.includes(line), `logged: ${line}`, lines);
  }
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

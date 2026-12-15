/**
 * Client sleep schedules over HTTP: the owner and team admins set quiet hours on Billing (members and other
 * clients can't, changes must come from this site, bad input is refused); in quiet hours a visit shows the
 * "Asleep on schedule" page instead of waking the preview and keep-awake is refused; "Wake early" lets visits
 * through until it ends; turning it off restores normal waking; every change is logged.
 * Run: npm run build && node scripts/test-sleep-schedule.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13061.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13061;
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
const other = sessionCookie("u-other");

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
  await webhook("opened", "asha/web", 1);
  const env = await waitFor(async () => {
    const found = await live(1);
    return found?.status === "ready" ? found : null;
  }, "asha/web#1 to be ready");
  const visit = (cookie = asha) => fetch(`${BASE}/p/asha/web/1/`, { redirect: "manual", headers: { cookie } });

  // Who can reach it.
  check((await api("GET", "/api/sleep-schedule")).status === 401, "signed-out visitors get 401");
  check((await api("GET", "/api/sleep-schedule", undefined, mem)).status === 403, "a team member can't see it");
  check((await api("GET", "/api/sleep-schedule", undefined, undefined, admin)).status === 400, "the admin without a client session gets 400");
  const start = await api("GET", "/api/sleep-schedule", undefined, asha);
  check(start.status === 200 && start.json.schedule === null && start.json.asleep === false, "no schedule to start with", start.json);
  check((await api("GET", "/api/sleep-schedule", undefined, adm)).status === 200, "a team admin can see it");
  check((await visit()).status === 200, "the preview opens normally");

  // Bad input and cross-site changes.
  const utcNow = new Date();
  const hhmm = (offsetMinutes) => {
    const d = new Date(utcNow.getTime() + offsetMinutes * 60_000);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };
  const quietNow = { timezone: "UTC", nights: { from: hhmm(-60), to: hhmm(120) }, daysOff: [] };
  for (const bad of [{ timezone: "Mars/Base", daysOff: [0] }, { timezone: "UTC" }, { timezone: "UTC", daysOff: [9] }, { timezone: "UTC", nights: { from: "7pm", to: "8am" } }]) {
    check((await api("PUT", "/api/sleep-schedule", bad, asha)).status === 400, `refused: ${JSON.stringify(bad)}`);
  }
  check((await api("PUT", "/api/sleep-schedule", quietNow, asha, { origin: "https://evil.example" })).status === 403, "a change from another site is refused");
  check((await api("PUT", "/api/sleep-schedule", quietNow, mem)).status === 403, "a member can't change it");
  check((await api("PUT", "/api/sleep-schedule", quietNow, other)).json.schedule !== null, "another client's schedule is their own");
  check((await api("GET", "/api/sleep-schedule", undefined, asha)).json.schedule === null, "and doesn't touch Asha's");
  check((await visit()).status === 200, "Asha's preview still opens");
  check((await api("PUT", "/api/sleep-schedule", { off: true }, other)).json.schedule === null, "the other client turns theirs off");

  // Quiet hours now.
  const set = await api("PUT", "/api/sleep-schedule", quietNow, asha);
  check(set.status === 200 && set.json.asleep === true && set.json.schedule.quietHours === 21, "the owner sets quiet hours covering now", set.json);
  check(typeof set.json.asleepUntilLabel === "string" && set.json.asleepUntilLabel.endsWith(quietNow.nights.to), "it says when previews can wake", set.json);
  const blocked = await visit();
  const page = await blocked.text();
  check(blocked.status === 503 && /Asleep on schedule/.test(page) && /sleep on a schedule to save credit/.test(page), "a visit shows the asleep page instead of waking it", blocked.status);
  check((await visit(mem)).status === 503, "for team members too");
  const keep = await api("POST", `/api/environments/${env.id}?action=keep_awake&hours=1`, undefined, undefined, admin);
  check(keep.status === 409 && /sleep on a schedule/.test(keep.json.error), "keep awake is refused in quiet hours", keep.json);

  // Wake early.
  check((await api("POST", "/api/sleep-schedule/wake", { hours: 3 }, adm)).status === 400, "only 1, 2 or 4 hours");
  check((await api("POST", "/api/sleep-schedule/wake", { hours: 1 }, mem)).status === 403, "a member can't wake them");
  const woke = await api("POST", "/api/sleep-schedule/wake", { hours: 1 }, adm);
  check(woke.status === 200 && woke.json.asleep === false && woke.json.wokenUntil, "a team admin wakes previews for an hour", woke.json);
  check((await visit()).status === 200, "the preview opens again");
  check((await api("POST", "/api/sleep-schedule/wake", { hours: 1 }, asha)).status === 409, "there's nothing to wake while already woken");
  const saved = await api("PUT", "/api/sleep-schedule", quietNow, asha);
  check(saved.json.wokenUntil === woke.json.wokenUntil, "saving the schedule again keeps the early wake", saved.json);
  const back = await api("DELETE", "/api/sleep-schedule/wake", undefined, asha);
  check(back.status === 200 && back.json.asleep === true && back.json.wokenUntil === null, "back to sleep now", back.json);
  check((await visit()).status === 503, "the asleep page is back");

  // Off.
  const off = await api("PUT", "/api/sleep-schedule", { off: true }, asha);
  check(off.status === 200 && off.json.schedule === null && off.json.asleep === false, "the owner turns it off", off.json);
  check((await visit()).status === 200, "visits wake the preview again");
  check((await api("POST", "/api/sleep-schedule/wake", { hours: 1 }, asha)).status === 409, "no wake-early without a schedule");

  const lines = (await api("GET", "/api/admin/activity?account=u-asha", undefined, undefined, admin)).json.entries.map((e) => `${e.by}|${e.detail}`);
  for (const line of [
    `Asha|Sleep schedule set: Asleep ${quietNow.nights.from} to ${quietNow.nights.to} every night (UTC)`,
    "Adm|Previews woken early for 1 hour",
    "Asha|Woken previews sent back to sleep",
    "Asha|Sleep schedule turned off",
  ]) {
    check(lines.includes(line), `logged: ${line}`, lines);
  }
  check(lines.filter((line) => line.startsWith("Asha|Sleep schedule set")).length === 1, "saving the same schedule again isn't logged twice", lines);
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

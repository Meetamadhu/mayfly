/**
 * Pausing a client: the admin pauses an account; its sessions stop working, it can't sign in with a password, its team
 * members are paused too; members can't be paused on their own; resuming lets them back in.
 * Run: npm run build && node scripts/test-pause.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13038.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13038;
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
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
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

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  let asha = sessionCookie("u-asha");
  const mem = sessionCookie("u-mem");
  // Give Asha a password so password sign-in can be checked.
  const link = await api("POST", "/api/admin/accounts/u-asha/password", { password: "correct horse" }, undefined, admin);
  check(link.status === 200, "setup: Asha has a password");
  // A new password ends earlier sign-ins, so Asha signs in with it.
  {
    const signin = await fetch(`${BASE}/api/auth/password`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ email: "asha@client.com", password: "correct horse" }) });
    asha = (signin.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_user="))?.split(";")[0] ?? asha;
  }

  check((await api("GET", "/api/billing", undefined, asha)).status === 200, "before: Asha is signed in");
  check((await api("POST", "/api/admin/accounts/u-asha/pause", { paused: true }, asha)).status === 401, "clients can't pause accounts");
  check((await api("POST", "/api/admin/accounts/u-mem/pause", { paused: true }, undefined, admin)).status === 400, "a team member can't be paused on their own");
  check((await api("POST", "/api/admin/accounts/u-asha/pause", { paused: "yes" }, undefined, admin)).status === 400, "paused must be true or false");
  const paused = await api("POST", "/api/admin/accounts/u-asha/pause", { paused: true }, undefined, admin);
  await api("POST", "/api/admin/accounts/u-asha/pause", { paused: true }, undefined, admin);
  check(paused.status === 200 && paused.json.paused === true && paused.json.suspendedAt, "the admin pauses Asha", paused.json);
  check((await api("GET", "/api/billing", undefined, asha)).status === 401, "Asha's session stops working");
  check((await api("GET", "/api/auth/session", undefined, asha)).json.signedIn === false, "Asha is shown as signed out");
  check((await api("GET", "/api/team", undefined, mem)).status === 401, "her team members are signed out too");
  const tryPw = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "correct horse" });
  check(tryPw.status === 403 && tryPw.json.code === "paused", "Asha can't sign in with her password", tryPw.json);
  check((await api("GET", "/api/billing", undefined, sessionCookie("u-ravi"))).status === 200, "other clients are unaffected");
  const listed = await api("GET", "/api/admin/accounts", undefined, undefined, admin);
  check(listed.json.users.find((u) => u.id === "u-asha").suspendedAt === paused.json.suspendedAt, "Admin → Accounts shows her as paused");

  const resumed = await api("POST", "/api/admin/accounts/u-asha/pause", { paused: false }, undefined, admin);
  check(resumed.status === 200 && resumed.json.paused === false, "the admin resumes Asha");
  check((await api("POST", "/api/auth/password", { email: "asha@client.com", password: "correct horse" })).status === 200, "Asha can sign in again");
  check((await api("GET", "/api/team", undefined, mem)).status === 200, "and so can her team");
  const lines = (await api("GET", "/api/admin/activity?account=u-asha", undefined, undefined, admin)).json.entries.map((e) => `${e.kind}|${e.by}|${e.detail}`);
  check(lines.includes("account_paused|Mayfly|Mayfly paused this account") && lines.includes("account_resumed|Mayfly|Mayfly resumed this account"), "pausing and resuming are logged", lines);
  check(lines.filter((l) => l.startsWith("account_paused")).length === 1, "pausing twice logs it once", lines);
  const own = (await api("GET", "/api/team/activity", undefined, asha)).json.entries.map((e) => e.kind);
  check(own.includes("account_paused") && own.includes("account_resumed"), "Asha sees it on her Team activity", own);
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

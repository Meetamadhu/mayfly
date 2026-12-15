/**
 * Deleting a client: only admins can; a client with team members can't be deleted until the members are; the deleted
 * client's session and password stop working, their repositories go back to the server, their paid orders stay in
 * Revenue under their name, and the email can sign up again as a new account.
 * Run: npm run build && node scripts/test-delete-client.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13048.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13048;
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
const paid = { id: "order_asha0001", amount: 500, status: "paid", mode: "live", purpose: "credit", createdAt: now, paidAt: now, paymentId: "pay_asha0001" };
const state = {
  environments: [],
  users,
  repoOwners: { "acme/shop": "u-asha", "acme/blog": "u-asha", "ravi/site": "u-ravi" },
  accounts: {
    "u-asha": { billing: { credited: 500, spent: 20, orders: [paid], warnBelow: 200 } },
    "u-ravi": { plan: { id: "payg", since: now, demo: false } },
  },
  repoRequests: [{ id: "rq1", repository: "acme/new", accountId: "u-asha", requestedBy: "u-asha", at: now }],
};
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
  check((await api("POST", "/api/admin/accounts/u-asha/password", { password: "correct horse" }, undefined, admin)).status === 200, "setup: Asha has a password");
  // A new password ends earlier sign-ins, so Asha signs in with it.
  {
    const signin = await fetch(`${BASE}/api/auth/password`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ email: "asha@client.com", password: "correct horse" }) });
    asha = (signin.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_user="))?.split(";")[0] ?? asha;
  }
  check((await api("GET", "/api/billing", undefined, asha)).status === 200, "before: Asha is signed in");

  check((await api("DELETE", "/api/admin/accounts/u-asha", undefined, asha)).status === 401, "clients can't delete accounts");
  check((await api("DELETE", "/api/admin/accounts/nobody", undefined, undefined, admin)).status === 404, "an unknown account is a 404");
  check((await api("DELETE", "/api/admin/accounts/bad%20id", undefined, undefined, admin)).status === 400, "a bad id is refused");
  const blocked = await api("DELETE", "/api/admin/accounts/u-asha", undefined, undefined, admin);
  check(blocked.status === 409 && blocked.json.code === "has_team" && blocked.json.members === 1, "a client with a team member can't be deleted yet", blocked.json);

  const gone = await api("DELETE", "/api/admin/accounts/u-mem", undefined, undefined, admin);
  check(gone.status === 200 && gone.json.name === "Mem", "the admin deletes the team member first", gone.json);
  check((await api("GET", "/api/team", undefined, mem)).status === 401, "the member's session stops working");

  const del = await api("DELETE", "/api/admin/accounts/u-asha", undefined, undefined, admin);
  check(del.status === 200 && del.json.freed.length === 2, "the admin deletes Asha; her two repositories are freed", del.json);
  check((await api("GET", "/api/billing", undefined, asha)).status === 401, "Asha's session stops working");
  const tryPw = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "correct horse" });
  check(tryPw.status !== 200, "Asha can't sign in with her old password", tryPw.json);

  const listed = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json;
  check(!listed.users.some((u) => u.id === "u-asha" || u.id === "u-mem"), "Asha and Mem are gone from Admin → Accounts");
  check(!listed.users.some((u) => u.repositories.includes("acme/shop") || u.repositories.includes("acme/blog")), "her repositories belong to nobody now (the server's plan)");
  check(listed.users.find((u) => u.id === "u-ravi")?.repositories.includes("ravi/site"), "other clients keep their repositories");

  const revenue = await api("GET", "/api/admin/revenue", undefined, undefined, admin);
  check(revenue.status === 200 && revenue.text.includes("Asha (deleted)"), "her payment stays in Revenue under her name", revenue.json);
  const requests = await api("GET", "/api/admin/repo-requests", undefined, undefined, admin);
  check(!requests.text.includes("acme/new"), "her pending repository request is dropped");

  const fresh = await api("POST", "/api/auth/signup", { email: "asha@client.com", password: "new password 1", name: "Asha" });
  check(fresh.status === 200 || fresh.status === 201, "the same email can sign up again as a new account", fresh.json);
  const after = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users.find((u) => u.email === "asha@client.com");
  check(after && after.id !== "u-asha" && after.plan === "Sandbox" && after.credit === 0, "the new account starts fresh, without the old credit", after);

  const lines = (await api("GET", "/api/admin/activity?account=u-asha", undefined, undefined, admin)).json.entries.map((e) => `${e.kind}|${e.detail}`);
  check(lines.some((l) => l.startsWith("account_deleted|")) && lines.some((l) => l.includes("Mem's account")), "both deletions are logged", lines);
  check((await api("GET", "/api/billing", undefined, sessionCookie("u-ravi"))).status === 200, "other clients are unaffected");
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

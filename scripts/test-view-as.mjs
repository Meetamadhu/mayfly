/**
 * "View as client" over HTTP: the admin opens a client's view; requests then run as that client (their session,
 * their billing, their banner without admin counts) and are read-only; the view-as cookie does nothing without the
 * admin's sign-in; stopping clears it; paused accounts can't be viewed; clients can't start it.
 * Run: npm run build && node scripts/test-view-as.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13045.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13045;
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
  { id: "u-gone", name: "Gone", email: "gone@other.com", createdAt: now, suspendedAt: now },
];
const payg = { id: "payg", since: now, demo: false };
const accounts = {
  "u-asha": { plan: payg, billing: { credited: 1000, spent: 900, warnBelow: 200, orders: [] } },
  "u-ravi": { plan: payg, billing: { credited: 500, spent: 600, warnBelow: 100, orders: [] } },
};
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users, accounts, repoOwners: { "asha/web": "u-asha" } }));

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
const ravi = sessionCookie("u-ravi");

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  check((await api("POST", "/api/admin/view-as", { userId: "u-asha" }, ravi)).status === 401, "clients can't start viewing as someone");
  check((await api("POST", "/api/admin/view-as", { userId: "nobody" }, undefined, admin)).status === 404, "unknown accounts are refused");
  check((await api("POST", "/api/admin/view-as", { userId: "u-gone" }, undefined, admin)).status === 409, "paused accounts can't be viewed");

  const started = await fetch(`${BASE}/api/admin/view-as`, { method: "POST", headers: { ...admin, origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ userId: "u-asha" }) });
  const setCookie = (started.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_view_as="));
  check(started.status === 200 && setCookie && /HttpOnly/.test(setCookie), "the admin starts viewing as Asha", setCookie);
  const viewCookie = setCookie.split(";")[0];

  const session = (await api("GET", "/api/auth/session", undefined, viewCookie, admin)).json;
  check(session.user?.name === "Asha" && session.viewAs === true, "requests now run as Asha, marked as a view", session);
  const withOwn = (await api("GET", "/api/auth/session", undefined, `${ravi}; ${viewCookie}`, admin)).json;
  check(withOwn.user?.name === "Asha" && withOwn.viewAs === true, "the admin's own client sign-in is set aside meanwhile", withOwn);
  const billing = (await api("GET", "/api/billing", undefined, viewCookie, admin)).json;
  check(billing.account === "user" && billing.credit === 100, "the admin sees Asha's billing", billing);
  const alert = (await api("GET", "/api/billing/alert", undefined, viewCookie, admin)).json;
  check(alert.account?.level === "low" && alert.lowClients === undefined, "the banner is Asha's, without admin counts", alert);
  check((await api("GET", "/api/admin/accounts", undefined, viewCookie, admin)).status === 200, "admin pages still load");
  const adminSession = (await api("GET", "/api/admin/session", undefined, viewCookie, admin)).json;
  check(adminSession.signedIn === false && adminSession.viewAs === true, "pages don't show admin buttons while viewing", adminSession);
  const envs = await api("GET", "/api/environments", undefined, viewCookie, admin);
  check(envs.status === 200 && envs.json.viewer === "user", "other APIs answer as the client, not the admin", envs.json?.viewer);

  const patch = await api("PATCH", "/api/billing", { warnBelow: 0 }, viewCookie, admin);
  check(patch.status === 403 && patch.json.code === "read_only", "changes are refused: it's read-only", patch.json);
  check((await api("POST", "/api/team/invites", { email: "x@y.com" }, viewCookie, admin)).status === 403, "inviting is refused too");
  check((await api("DELETE", "/api/auth/session", undefined, viewCookie, admin)).status === 403, "signing Asha out is refused");
  check((await api("GET", "/api/billing", undefined, viewCookie, admin)).json.warnBelow === 200, "nothing changed on Asha's account");

  const asSignIn = (await api("GET", "/api/auth/session", undefined, `mayfly_user=${viewCookie.split("=")[1]}`)).json;
  check(asSignIn.signedIn === false, "the view-as token can't be used as Asha's sign-in cookie", asSignIn);
  const noAdmin = (await api("GET", "/api/auth/session", undefined, viewCookie)).json;
  check(noAdmin.signedIn === false, "the view-as cookie alone signs nobody in", noAdmin);
  const raviOnly = (await api("GET", "/api/auth/session", undefined, `${ravi}; ${viewCookie}`)).json;
  check(raviOnly.user?.name === "Ravi" && !raviOnly.viewAs, "without the admin sign-in a client stays themselves", raviOnly);
  check((await api("PATCH", "/api/billing", { warnBelow: 50 }, `${ravi}; ${viewCookie}`)).status === 200, "and can still make changes");

  const stop = await fetch(`${BASE}/api/admin/view-as`, { method: "DELETE", headers: { ...admin, origin: BASE, cookie: viewCookie } });
  const cleared = (stop.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_view_as="));
  check(stop.status === 200 && /Max-Age=0/.test(cleared ?? ""), "stopping clears the view", cleared);
  const out = await fetch(`${BASE}/api/admin/session`, { method: "DELETE", headers: { origin: BASE } });
  check((out.headers.getSetCookie?.() ?? []).some((c) => c.startsWith("mayfly_view_as=") && /Max-Age=0/.test(c)), "admin sign-out also ends any view");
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

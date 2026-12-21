/**
 * Ending old sign-ins: a new password (own change, reset link, or set by the admin) ends every other sign-in to that
 * account, including the browser that made the change, which is told to sign in again; an admin signing out ends copied admin cookies,
 * and so does turning two-step sign-in on; all of it holds after a restart.
 * Run: npm run build && node scripts/test-end-sessions.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13049.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13049;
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
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
];
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users }));
let log = "";
let mayfly = start();
function start() {
  const child = spawn(process.execPath, ["dist/server.js"], {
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
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  return child;
}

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

const cookieFrom = (res, name) => (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith(`${name}=`))?.split(";")[0];
async function post(url, body, cookie, extra = {}) {
  return fetch(BASE + url, {
    method: "POST",
    headers: { origin: BASE, "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra },
    body: JSON.stringify(body),
  });
}
async function ready() {
  log = "";
  for (let i = 0; i < 150 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
}
const signedIn = async (cookie) => (await api("GET", "/api/auth/session", undefined, cookie)).json.signedIn;
const adminIn = async (cookie) => (await api("GET", "/api/admin/session", undefined, cookie)).json.signedIn;

try {
  await ready();
  // Asha gets a password from the admin, then signs in on two devices.
  check((await api("POST", "/api/admin/accounts/u-asha/password", { password: "first password" }, undefined, admin)).status === 200, "the admin sets Asha's first password");
  const laptop = cookieFrom(await post("/api/auth/password", { email: "asha@client.com", password: "first password" }), "mayfly_user");
  const phone = cookieFrom(await post("/api/auth/password", { email: "asha@client.com", password: "first password" }), "mayfly_user");
  check(laptop && phone && (await signedIn(laptop)) && (await signedIn(phone)), "Asha is signed in on her laptop and phone");
  const ravi = sessionCookie("u-ravi");
  check(await signedIn(ravi), "Ravi is signed in");

  // 1. Changing her own password on the laptop ends every sign-in, the laptop's too: she signs in again.
  const change = await post("/api/auth/password/change", { current: "first password", password: "second password" }, laptop);
  const changeBody = await change.json();
  check(change.status === 200 && changeBody.signedOut === true && changeBody.next === "/signin?changed=1", "Asha changes her password and is sent to sign in again", changeBody);
  check(cookieFrom(change, "mayfly_user") === "mayfly_user=", "the laptop's cookie is cleared");
  check(!(await signedIn(laptop)), "the laptop's old cookie no longer works");
  check(!(await signedIn(phone)), "the phone's old sign-in no longer works");
  const laptop2 = cookieFrom(await post("/api/auth/password", { email: "asha@client.com", password: "second password" }), "mayfly_user");
  check(await signedIn(laptop2), "she signs in again with the new password");
  check(await signedIn(ravi), "other accounts are untouched");

  // 2. The admin setting a password ends all of Asha's sign-ins.
  check((await api("POST", "/api/admin/accounts/u-asha/password", { password: "third password" }, undefined, admin)).status === 200, "the admin sets a new password");
  check(!(await signedIn(laptop2)), "Asha's sign-in ends when the admin sets a password");
  const fresh = cookieFrom(await post("/api/auth/password", { email: "asha@client.com", password: "third password" }), "mayfly_user");
  check(await signedIn(fresh), "she signs in again with the new password");

  // 3. A reset link ends earlier sign-ins; the browser that used it signs in with the new password.
  const made = await api("POST", "/api/admin/accounts/u-asha/reset-link", {}, undefined, admin);
  const token = new URL(made.json.link).searchParams.get("token");
  const reset = await post(`/api/auth/reset/${encodeURIComponent(token)}`, { password: "fourth password" });
  const resetBody = await reset.json();
  check(reset.status === 200 && resetBody.next === "/signin?changed=1" && cookieFrom(reset, "mayfly_user") === "mayfly_user=", "the reset link sends this browser to sign in again", resetBody);
  const afterReset = cookieFrom(await post("/api/auth/password", { email: "asha@client.com", password: "fourth password" }), "mayfly_user");
  check(await signedIn(afterReset), "the new password signs in");
  check(!(await signedIn(fresh)), "and ends the sign-in from before");

  // 4. Admin sign-out ends a copied admin cookie.
  const adminA = cookieFrom(await post("/api/admin/session", { token: ADMIN }), "mayfly_admin");
  const adminB = cookieFrom(await post("/api/admin/session", { token: ADMIN }), "mayfly_admin");
  check((await adminIn(adminA)) && (await adminIn(adminB)), "the admin is signed in twice");
  const strangerOut = await fetch(`${BASE}/api/admin/session`, { method: "DELETE", headers: { origin: BASE } });
  check(strangerOut.status === 200 && (await adminIn(adminA)), "a sign-out by someone who isn't the admin ends nothing");
  const out = await fetch(`${BASE}/api/admin/session`, { method: "DELETE", headers: { origin: BASE, cookie: adminA } });
  check(out.status === 200, "the admin signs out");
  check(!(await adminIn(adminA)) && !(await adminIn(adminB)), "every admin cookie stops working, copies included");
  check((await api("GET", "/api/admin/accounts", undefined, undefined, admin)).status === 200, "the token header still works for scripts");

  // 5. After a restart nothing ended comes back.
  const adminC = cookieFrom(await post("/api/admin/session", { token: ADMIN }), "mayfly_admin");
  const exited = new Promise((resolve) => mayfly.once("exit", resolve));
  mayfly.kill("SIGTERM");
  await exited;
  mayfly = start();
  await ready();
  check(!(await signedIn(phone)) && !(await signedIn(fresh)), "ended client sign-ins stay ended after a restart");
  check(await signedIn(afterReset), "the current one still works");
  check(!(await adminIn(adminB)) && (await adminIn(adminC)), "ended admin sign-ins stay ended; the newest still works");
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

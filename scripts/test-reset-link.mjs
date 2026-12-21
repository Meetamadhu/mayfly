/**
 * Password reset links: an admin makes a one-time link for a client; the client opens it, sets a new password and is
 * signed in; the link works once; a new link replaces an older one; clients can't make links.
 * Run: npm run build && node scripts/test-reset-link.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13037.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13037;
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
  const tokenOf = (link) => new URL(link).searchParams.get("token");

  check((await api("POST", "/api/admin/accounts/u-asha/reset-link", undefined, sessionCookie("u-ravi"))).status === 401, "clients can't make reset links");
  check((await api("POST", "/api/admin/accounts/nobody/reset-link", undefined, undefined, admin)).status === 404, "no link for an unknown account");
  const first = await api("POST", "/api/admin/accounts/u-asha/reset-link", undefined, undefined, admin);
  check(first.status === 201 && first.json.link.startsWith(`${BASE}/reset?token=`) && first.json.email === "asha@client.com", "the admin makes a reset link", first.json);
  const second = await api("POST", "/api/admin/accounts/u-asha/reset-link", undefined, undefined, admin);
  check((await api("GET", `/api/auth/reset/${tokenOf(first.json.link)}`)).status === 404, "a new link replaces the old one");
  const token = tokenOf(second.json.link);
  const view = await api("GET", `/api/auth/reset/${token}`);
  check(view.status === 200 && view.json.name === "Asha" && view.json.email === "asha@client.com", "the link shows whose password it resets", view.json);
  check((await api("GET", "/api/auth/reset/not-a-token")).status === 404, "an unknown link is refused");
  check((await api("POST", `/api/auth/reset/${token}`, { password: "short" })).status === 400, "the new password needs 8+ characters");
  check((await api("POST", `/api/auth/reset/${token}`, { password: "new horse staple" }, undefined, { origin: "https://evil.example" })).status === 403, "another site can't use the link");
  const done = await fetch(`${BASE}/api/auth/reset/${token}`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ password: "new horse staple" }) });
  const doneBody = await done.json();
  check(done.status === 200 && doneBody.next === "/signin?changed=1" && (done.headers.getSetCookie?.() ?? []).some((c) => c.startsWith("mayfly_user=;")), "the client sets a new password and is sent to sign in again", doneBody);
  check((await api("POST", `/api/auth/reset/${token}`, { password: "another one here" })).status === 404, "a link works only once");
  const signin = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "new horse staple" });
  check(signin.status === 200, "the new password signs in");

  // Password changes are recorded in the account's activity log.
  const setByAdmin = await api("POST", "/api/admin/accounts/u-asha/password", { password: "admin set this one" }, undefined, admin);
  check(setByAdmin.status === 200, "the admin sets a password");
  check((await api("GET", "/api/auth/session", undefined, sessionCookie("u-asha"))).json.signedIn === false, "a new password from the admin ends Asha's old sign-in");
  const relog = await fetch(`${BASE}/api/auth/password`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ email: "asha@client.com", password: "admin set this one" }) });
  const ashaNow = (relog.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_user="))?.split(";")[0];
  const changed = await api("POST", "/api/auth/password/change", { current: "admin set this one", password: "my own new one" }, ashaNow);
  check(changed.status === 200, "Asha changes her own password", changed.json);
  const entries = (await api("GET", "/api/admin/activity?account=u-asha", undefined, undefined, admin)).json.entries;
  const lines = entries.map((e) => `${e.kind}|${e.by}|${e.detail}`);
  check(lines.filter((l) => l === "reset_link_made|Mayfly|Mayfly made a password reset link for Asha").length === 2, "each reset link is logged", lines);
  check(lines.includes("password_changed|Asha|Asha set a new password with a reset link"), "using the link is logged", lines);
  check(lines.includes("password_changed|Mayfly|Mayfly set a new password for Asha"), "the admin setting a password is logged", lines);
  check(lines.includes("password_changed|Asha|Asha changed their password"), "changing your own password is logged", lines);
  check(entries.every((e) => !/horse|admin set this|my own new/.test(e.detail)), "passwords never appear in the log");
  check((await api("GET", "/api/admin/activity?account=u-ravi", undefined, undefined, admin)).json.entries.length === 0, "other accounts' logs are untouched");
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

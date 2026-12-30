/**
 * Repository requests over HTTP: a client (owner or team admin) asks for a repository; plain members and visitors
 * can't; duplicates, other accounts' repositories and bad names are refused; the admin sees requests with whether
 * they can build, approves (the repository becomes the account's) or declines; cancelling works; every step is
 * logged on the account; another client never sees them. The Sandbox allows one repository, waiting requests included.
 * Run: npm run build && node scripts/test-repo-requests.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13043.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13043;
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
  { id: "u-neha", name: "Neha", email: "neha@free.com", createdAt: now },
];
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({
  environments: [],
  users,
  repoOwners: { "ravi/app": "u-ravi" },
  // Asha's team asks for several, so it is on Pay as you go. Ravi and Neha are on the Sandbox new accounts start on.
  accounts: { "u-asha": { plan: { id: "payg", since: now, demo: false } } },
}));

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
    PREVIEW_REPOS: "acme/website",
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
const ravi = sessionCookie("u-ravi");
const ask = (repository, cookie = asha, note) => api("POST", "/api/repos/requests", { repository, ...(note ? { note } : {}) }, cookie);

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  check((await api("GET", "/api/repos")).status === 401, "visitors can't see repositories");
  const empty = await api("GET", "/api/repos", undefined, asha);
  check(empty.status === 200 && empty.json.repositories.length === 0 && empty.json.canRequest === true, "a new client has none and can ask", empty.json);

  const first = await ask("https://github.com/Acme/Website.git", asha, "app is in web/");
  check(first.status === 201 && first.json.request.repository === "acme/website" && first.json.request.note === "app is in web/", "the owner asks with a GitHub URL", first.json);
  check((await ask("acme/website", adm)).status === 409, "asking twice is refused");
  check((await ask("ravi/app")).json?.code === "taken" && !/Ravi/.test((await ask("ravi/app")).json.error), "another account's repository is refused without saying whose");
  check((await ask("not a repo")).status === 400, "a bad name is refused");
  const second = await ask("acme/docs", adm);
  check(second.status === 201, "a team admin can ask too");
  check((await ask("acme/other", mem)).status === 403, "a plain member can't ask");
  check((await api("POST", "/api/repos/requests", { repository: "acme/x" }, asha, { origin: "https://evil.example" })).status === 403, "another site can't ask");

  const memView = await api("GET", "/api/repos", undefined, mem);
  check(memView.json.requests.length === 2 && memView.json.canRequest === false, "members see the team's requests but can't ask", memView.json);
  check((await api("GET", "/api/repos", undefined, ravi)).json.requests.length === 0, "another client doesn't see them");

  check((await api("GET", "/api/admin/repo-requests", undefined, asha)).status === 401, "clients can't read the admin list");
  const list = (await api("GET", "/api/admin/repo-requests", undefined, undefined, admin)).json.requests;
  const web = list.find((r) => r.repository === "acme/website");
  const docs = list.find((r) => r.repository === "acme/docs");
  check(list.length === 2 && web.account === "Asha (asha@client.com)" && web.building === true && docs.building === false && docs.by === "Adm", "the admin sees requests, who asked and whether they can build", list);
  check((await api("GET", "/api/billing/alert", undefined, undefined, admin)).json.repoRequests === 2, "the admin banner counts waiting requests");

  check((await api("POST", `/api/admin/repo-requests/${web.id}`, { approve: "yes" }, undefined, admin)).status === 400, "approve must be true or false");
  const ok = await api("POST", `/api/admin/repo-requests/${web.id}`, { approve: true }, undefined, admin);
  check(ok.status === 200 && ok.json.building === true, "the admin approves", ok.json);
  const after = (await api("GET", "/api/repos", undefined, asha)).json;
  check(after.repositories.some((r) => r.repository === "acme/website" && r.building) && after.requests.length === 1, "the repository is now the client's", after);
  const owners = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users.find((u) => u.id === "u-asha").repositories;
  check(owners.includes("acme/website"), "Admin → Accounts lists it under the client", owners);
  check((await api("POST", `/api/admin/repo-requests/${web.id}`, { approve: true }, undefined, admin)).status === 404, "a request is answered once");

  const third = await ask("acme/blog");
  check((await api("DELETE", `/api/repos/requests/${third.json.request.id}`, undefined, ravi)).status === 404, "another client can't cancel it");
  check((await api("DELETE", `/api/repos/requests/${third.json.request.id}`, undefined, asha)).status === 200, "the owner cancels a request");
  check((await api("POST", `/api/admin/repo-requests/${docs.id}`, { approve: false }, undefined, admin)).status === 200, "the admin declines one");
  check((await api("GET", "/api/repos", undefined, asha)).json.requests.length === 0, "nothing is left waiting");
  check((await api("GET", "/api/billing/alert", undefined, undefined, admin)).json.repoRequests === 0, "the banner count clears");

  // Assigning by hand in the admin form also answers a matching request.
  await ask("acme/shop");
  await api("PUT", "/api/admin/repo-owners", { repository: "acme/shop", userId: "u-asha" }, undefined, admin);
  check((await api("GET", "/api/repos", undefined, asha)).json.requests.length === 0, "assigning by hand clears the matching request");

  const lines = (await api("GET", "/api/admin/activity?account=u-asha", undefined, undefined, admin)).json.entries.map((e) => `${e.kind}|${e.by}|${e.detail}`);
  for (const line of [
    "repo_requested|Asha|Asked to connect acme/website",
    "repo_requested|Adm|Asked to connect acme/docs",
    "repo_added|Mayfly|Mayfly connected acme/website",
    "repo_request_cancelled|Asha|Cancelled the request for acme/blog",
    "repo_request_declined|Mayfly|Mayfly declined the request for acme/docs",
  ]) check(lines.includes(line), `logged: ${line}`, lines);

  // The Sandbox: one repository, counting a waiting request.
  const neha = sessionCookie("u-neha");
  check(empty.json.limit === null, "Pay as you go has no repository limit", empty.json);
  const free = (await api("GET", "/api/repos", undefined, neha)).json;
  check(free.limit?.plan === "Sandbox" && free.limit.max === 1, "the Sandbox says it includes one repository", free);
  check((await ask("ravi/other", ravi)).json?.code === "plan_limit", "a Sandbox account with a repository can't ask for another");
  const one = await ask("neha/app", neha);
  check(one.status === 201, "a Sandbox account asks for its first repository", one.json);
  const two = await ask("neha/blog", neha);
  check(two.status === 409 && two.json.code === "plan_limit" && /Cancel your waiting request/.test(two.json.error), "a second request is refused while the first waits", two.json);
  check((await ask("neha/app", neha)).json?.code === "duplicate", "asking for the same one still says it's a duplicate");
  await api("DELETE", `/api/repos/requests/${one.json.request.id}`, undefined, neha);
  const swapped = await ask("neha/blog", neha);
  check(swapped.status === 201, "after cancelling, another can be asked for", swapped.json);
  // As with requests left from before the limit: the account gets a repository while one waits.
  await api("PUT", "/api/admin/repo-owners", { repository: "neha/site", userId: "u-neha" }, undefined, admin);
  const left = (await api("GET", "/api/admin/repo-requests", undefined, undefined, admin)).json.requests.find((r) => r.id === swapped.json.request.id);
  check(/neha\/site/.test(left.overLimit ?? ""), "the admin is warned that approving goes over the limit", left);
  const refused = await api("POST", `/api/admin/repo-requests/${left.id}`, { approve: true }, undefined, admin);
  check(refused.status === 409 && refused.json.code === "plan_limit", "and approving it is refused", refused.json);
  await api("PUT", "/api/admin/repo-owners", { repository: "neha/site", userId: null }, undefined, admin);
  check((await api("POST", `/api/admin/repo-requests/${left.id}`, { approve: true }, undefined, admin)).status === 200, "within the limit it is approved");
  check((await ask("neha/more", neha)).json?.code === "plan_limit", "once connected, no more requests on the Sandbox");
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

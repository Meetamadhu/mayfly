/**
 * The welcome checklist over HTTP (/api/welcome): only the account owner gets it; steps tick themselves off from the
 * account (repository connected, request waiting, credit, chat alerts, team); Hide is kept on the account and
 * survives reloads; DELETE brings it back; team members see nothing; visitors get 401; cross-site changes and
 * view-as can't hide it. "First preview" stays ticked once seen.
 * Run: npm run build && node scripts/test-welcome.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13054.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13054;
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
  { id: "u-new", name: "Neha", email: "neha@new.com", createdAt: now },
];
const environments = [
  {
    id: "env-1",
    repository: "asha/web",
    prNumber: 7,
    sha: "abcdef1234567",
    branch: "feat/x",
    status: "failed",
    deploymentId: null,
    url: null,
    createdAt: now,
    updatedAt: now,
    expiresAt: "2099-01-01T00:00:00.000Z",
    lastActiveAt: now,
    destroyedAt: null,
    destroyReason: null,
    error: "build failed",
    updateGeneration: 0,
    comments: [],
  },
];
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({
    environments,
    users,
    repoOwners: { "asha/web": "u-asha" },
    repoRequests: [{ id: "rr_abcdefgh12", repository: "ravi/app", accountId: "u-ravi", requestedBy: "u-ravi", at: now }],
    accounts: {
      "u-asha": { billing: { credited: 500, spent: 0, orders: [], warnBelow: 200 }, chat: { discord: "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-abcdefghij" } },
    },
  }),
);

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
  return { status: res.status, json, text };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const asha = sessionCookie("u-asha");
const done = (view) => Object.fromEntries(view.steps.map((step) => [step.id, step.done]));

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const fresh = await api("GET", "/api/welcome", undefined, sessionCookie("u-new"));
  check(fresh.status === 200 && fresh.json.show === true && fresh.json.done === 0 && fresh.json.next === "repository", "a new client sees the checklist with nothing done", fresh.json);

  const ravi = await api("GET", "/api/welcome", undefined, sessionCookie("u-ravi"));
  check(ravi.status === 200 && !done(ravi.json).repository && ravi.json.steps[0].detail.includes("ravi/app"), "a repository request waiting for approval is shown, not ticked", ravi.json.steps[0]);

  const mine = await api("GET", "/api/welcome", undefined, asha);
  const ticks = done(mine.json);
  check(ticks.repository && ticks.preview && ticks.plan && ticks.alerts && ticks.team, "steps tick themselves off from the account (team: Mem joined)", ticks);
  check(mine.json.show === false && mine.json.complete === true, "with the required steps done it goes away by itself", mine.json);
  check(!mine.text.includes("AbCdEf"), "the chat link never comes back");

  let state = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));
  check(Boolean(state.accounts["u-asha"].welcome?.previewAt), "the first preview is remembered", state.accounts["u-asha"].welcome);
  state.environments = [];
  await writeFile(path.join(root, "data", "state.json"), JSON.stringify(state));
  const later = await api("GET", "/api/welcome", undefined, asha);
  check(done(later.json).preview === true, "first preview stays ticked after the preview is removed", later.json.steps[1]);

  const member = await api("GET", "/api/welcome", undefined, sessionCookie("u-mem"));
  check(member.status === 200 && member.json.show === false && !member.json.steps, "a team member doesn't get the owner's checklist", member.json);
  check((await api("POST", "/api/welcome/hide", undefined, sessionCookie("u-mem"))).status === 403, "a team member can't hide it");
  check((await api("GET", "/api/welcome")).status === 401, "visitors get 401");
  check((await api("GET", "/api/welcome", undefined, undefined, admin)).status === 401, "the admin without a user session has the setup guide instead");

  const neha = sessionCookie("u-new");
  check((await api("POST", "/api/welcome/hide", undefined, neha, { origin: "https://evil.test" })).status === 403, "a cross-site Hide is refused");
  const hidden = await api("POST", "/api/welcome/hide", undefined, neha);
  check(hidden.status === 200 && hidden.json.show === false && hidden.json.hidden === true, "Hide puts it away", hidden.json);
  check((await api("GET", "/api/welcome", undefined, neha)).json.show === false, "it stays hidden on the next visit (any device)");
  const back = await api("DELETE", "/api/welcome/hide", undefined, neha);
  check(back.status === 200 && back.json.show === true, "the account menu's Getting started brings it back", back.json);

  const docs = await fetch(`${BASE}/docs/quickstart`);
  check(docs.status === 200 && (await docs.text()).includes("in the account menu brings it back"), "the Quickstart mentions the checklist");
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

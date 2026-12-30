/**
 * A client extends their own preview: the account that owns the repository and its teammates may, with the admin's
 * limits; another account, a visitor and another site may not, and clients still can't use the admin-only actions.
 * They also see the comments on their own previews, and nobody else does.
 * Run: npm run build && node scripts/test-client-extend.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13091. MONGODB_URI is ignored.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13091;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 600)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

function sessionCookie(userId) {
  const key = createHash("sha256").update(`mayfly-user-session:${SESSION_SECRET}`).digest();
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `mayfly_user=${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}

const now = new Date().toISOString();
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({
    environments: [],
    users: [
      { id: "u-owner", name: "Omar", email: "omar@client.test", createdAt: now },
      { id: "u-mate", name: "Mira", email: "mira@client.test", createdAt: now, teamOwnerId: "u-owner" },
      { id: "u-other", name: "Otto", email: "otto@other.test", createdAt: now },
      { id: "u-paused", name: "Pia", email: "pia@paused.test", createdAt: now, suspendedAt: now },
    ],
    repoOwners: { "acme/web": "u-owner" },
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
    PREVIEW_REPOS: "acme/web",
    PREVIEW_TTL_HOURS: "4",
    PREVIEW_MAX_LIFETIME_HOURS: "24",
    GITHUB_TOKEN: "",
    MAYFLY_ADMIN_TOKEN: ADMIN,
    MAYFLY_SESSION_SECRET: SESSION_SECRET,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (c) => (log += c));
mayfly.stderr.on("data", (c) => (log += c));

const admin = { authorization: `Bearer ${ADMIN}`, origin: BASE };
const as = (id, origin = BASE) => ({ cookie: sessionCookie(id), origin });
async function api(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

try {
  for (let i = 0; !/Mayfly ready/.test(log); i += 1) {
    if (i > 150 || mayfly.exitCode != null) throw new Error(`Mayfly did not start:\n${log}`);
    await sleep(100);
  }
  let r = await api("POST", "/api/previews", { repository: "acme/web", branch: "feat/x", prNumber: 5 }, admin);
  check(r.status === 200, "the admin starts a preview for the client's repository", r.json);
  const id = r.json.environment.id;
  const env = async () => (await api("GET", "/api/environments", undefined, admin)).json.environments.find((e) => e.id === id);
  for (let i = 0; (await env()).status !== "ready"; i += 1) {
    if (i > 60) throw new Error(`The preview wasn't ready:\n${log.slice(-1500)}`);
    await sleep(250);
  }
  const extend = (hours, headers) => api("POST", `/api/environments/${id}?action=extend&hours=${hours}`, undefined, headers);
  const start = Date.parse((await env()).expiresAt);

  r = await extend(2, as("u-owner"));
  check(r.status === 200 && Date.parse(r.json.environment.expiresAt) - start === 2 * 3600_000, "the owner extends their own preview by 2 hours", r.json);
  check(r.json.environment.comments.length === 0 && !("githubCommentId" in r.json.environment), "and gets only what clients may see");
  r = await extend(4, as("u-mate"));
  check(r.status === 200 && Date.parse(r.json.environment.expiresAt) - start === 6 * 3600_000, "a teammate extends it by 4 more", r.json);

  const before = (await env()).expiresAt;
  check((await extend(4, as("u-other"))).status === 404, "another account can't extend it, or learn that it exists");
  check((await extend(4, {})).status === 401, "a visitor can't extend it");
  check((await extend(4, as("u-paused"))).status === 401, "a paused account can't");
  check((await extend(4, as("u-owner", "https://evil.example"))).status === 403, "another site can't do it for the owner");
  check((await extend(5, as("u-owner"))).status === 400, "only the offered hours are taken");
  for (const action of ["destroy", "sleep", "keep_awake&hours=2", "rebuild"]) {
    check((await api("POST", `/api/environments/${id}?action=${action}`, undefined, as("u-owner"))).status === 401, `a client still can't use ${action.split("&")[0]}`);
  }
  check((await env()).expiresAt === before, "none of those changed when it ends");

  r = await extend(24, as("u-owner"));
  const after = await env();
  check(r.status === 200 && Date.parse(after.expiresAt) - Date.parse(after.createdAt) === 24 * 3600_000, "extending stops at the longest a preview may be kept", after);
  r = await extend(2, as("u-owner"));
  check(r.status === 400 && /longest/.test(r.json.error), "and then says so", r.json);

  const pin = { author: "Rita", body: "The button is too small", path: "/", x: 10, y: 10, w: 40, h: 20, viewportWidth: 1200 };
  const link = (await api("GET", "/api/feedback/acme/web/5", undefined, as("u-owner"))).json.link;
  r = await api("POST", "/api/feedback/acme/web/5", pin, { "x-mayfly-feedback-key": new URL(link).searchParams.get("key") });
  check(r.status === 200 || r.status === 201, "a reviewer with the link comments on the preview", r);
  const board = async (headers) => (await api("GET", "/api/environments", undefined, headers)).json;
  for (const who of ["u-owner", "u-mate"]) {
    const seen = (await board(as(who))).environments.find((e) => e.id === id);
    check(seen?.feedback?.length === 1 && seen.feedback[0].body === pin.body && seen.feedback[0].author === "Rita", `${who} gets the comment with their preview`, seen);
  }
  for (const [who, headers] of [["another account", as("u-other")], ["a visitor", {}], ["a paused account", as("u-paused")]]) {
    check(!JSON.stringify(await board(headers)).includes(pin.body), `${who} doesn't`);
  }
  check(!JSON.stringify((await api("GET", `/api/environments/${id}`, undefined, as("u-other"))).json).includes(pin.body), "nor from the preview's own address");
  console.log(`\n${passed} checks passed`);
} finally {
  if (mayfly.exitCode == null) {
    const exited = new Promise((resolve) => mayfly.once("exit", resolve));
    mayfly.kill("SIGTERM");
    await exited;
  }
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

/**
 * A preview's live logs and usage over HTTP (/api/environments/:id/logs/stream, /logs, /usage): only the Mayfly
 * admin and the signed-in team of the account that owns the repository get them; another client, a visitor and a
 * bad id get 404. Secrets in the build log are replaced with [hidden] before they're sent. Live logs are counted, so
 * one person can't hold more than six open.
 * Run: npm run build && node scripts/test-live-logs.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13053.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13053;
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

const now = new Date().toISOString();
const later = new Date(Date.now() + 24 * 3600_000).toISOString();
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
];
// Made-up secrets, built from parts so secret scanners don't take them for real ones.
const TOKEN = ["ghp", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"].join("_");
const DB_PASSWORD = "s3cret-" + "Passw0rd";
// A value the client saves as a repository variable (Repositories page), which the app then prints.
const CLIENT_VAR = "plain" + "-looking-value-42";
const env = (id, repository, prNumber, error) => ({
  id,
  repository,
  prNumber,
  sha: "abcdef1234567",
  branch: "private-branch-name",
  status: "failed",
  deploymentId: null,
  url: null,
  createdAt: now,
  updatedAt: now,
  expiresAt: later,
  lastActiveAt: now,
  destroyedAt: null,
  destroyReason: null,
  error,
  updateGeneration: 0,
  comments: [],
});
const environments = [
  env(
    "env-asha",
    "asha/web",
    3,
    [
      "Build failed (exit 1).",
      "Step 4/7 : RUN npm ci",
      `npm ERR! fetching with token ${TOKEN}`,
      `connecting to postgres://app:${DB_PASSWORD}@db:5432/app`,
      "API_KEY=abc123def456ghi",
      `the app said ${CLIENT_VAR} out loud`,
    ].join("\n"),
  ),
  env("env-ravi", "ravi/app", 4, "Build failed (exit 2).\nsomething else"),
];
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({ environments, users, accounts: {}, repoOwners: { "asha/web": "u-asha", "ravi/app": "u-ravi" } }),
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
    MAYFLY_SECRETS_KEY: randomBytes(32).toString("hex"),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (chunk) => (log += chunk));
mayfly.stderr.on("data", (chunk) => (log += chunk));

async function api(url, headers = {}, method = "GET", body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { origin: BASE, ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

/** Opens a live log and reads it until a status event arrives. Returns the events and the open connection. */
async function stream(url, headers = {}) {
  const controller = new AbortController();
  const res = await fetch(BASE + url, { headers, signal: controller.signal });
  if (res.status !== 200) {
    const text = await res.text();
    return { status: res.status, text, events: [], close: () => {} };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const events = [];
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !events.some((e) => e.event === "status")) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (event && data) events.push({ event, data: JSON.parse(data) });
    }
  }
  return {
    status: 200,
    type: res.headers.get("content-type"),
    events,
    close: () => controller.abort(),
  };
}

const admin = { authorization: `Bearer ${ADMIN}` };
/** A page as text, with React's comment markers and escaped apostrophes tidied. */
const page_ = async (url, headers = {}) =>
  (await (await fetch(BASE + url, { headers })).text()).replace(/<!-- -->/g, "").replace(/There&#x27;s/g, "There's");
const asha = { cookie: sessionCookie("u-asha") };
const mem = { cookie: sessionCookie("u-mem") };
const ravi = { cookie: sessionCookie("u-ravi") };
const BUILD = "/api/environments/env-asha/logs/stream?source=build";

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }

  // Who may watch.
  check((await stream(BUILD)).status === 404, "a visitor can't open a preview's build log");
  check((await stream(BUILD, ravi)).status === 404, "another client can't open it either");
  check((await api("/api/environments/env-asha/usage", ravi)).status === 404, "another client can't read its CPU and memory");
  check((await api("/api/environments/env-asha/logs", ravi)).status === 404, "another client can't read its app output");
  check((await api("/api/environments/env-asha/usage")).status === 404, "a visitor can't read its CPU and memory");
  for (const page of ["/preview/asha/web/3", "/view/asha/web/3"]) {
    for (const [who, headers] of [["a visitor", {}], ["another client", ravi]]) {
      const seen = await page_(page, headers);
      check(!seen.includes("private-branch-name") && !/build failed|be built/i.test(seen) && seen.includes("no preview for this pull request"), `${who} learns nothing about the preview on ${page}`);
    }
  }
  check(/couldn(&#x27;|')t be built/.test(await page_("/view/asha/web/3", asha)), "its owner still sees why it isn't live");
  check((await page_("/preview/asha/web/3", asha)).includes("This preview has been removed"), "and so on the preview page");
  check((await stream("/api/environments/nope/logs/stream?source=build", admin)).status === 404, "an unknown preview is not found");
  check((await stream("/api/environments/env-asha/logs/stream?source=other", asha)).status === 400, "an unknown log source is refused");

  const saved = await api("/api/repos/asha/web/vars", asha, "PUT", { vars: [{ name: "SOME_SETTING", value: CLIENT_VAR }] });
  check(saved.status === 200, "the client saves a repository variable", saved.json);

  const own = await stream(BUILD, asha);
  check(own.status === 200 && /text\/event-stream/.test(own.type ?? ""), "the owner gets a live build log", own.type);
  const lines = own.events.find((e) => e.event === "lines")?.data;
  check(lines?.reset === true && lines.lines[0] === "Build failed (exit 1).", "it starts with the failed build's lines", lines);
  const text = lines.lines.join("\n");
  check(!text.includes(TOKEN) && !text.includes(DB_PASSWORD) && !text.includes("abc123def456ghi"), "secrets in the build log are hidden", text);
  check(!text.includes(CLIENT_VAR) && text.includes("the app said [hidden] out loud"), "a variable the client saved is hidden too, whatever its name or shape", text);
  check((text.match(/\[hidden\]/g) ?? []).length === 4, "and each one is marked [hidden]", text);
  check(own.events.find((e) => e.event === "status")?.data.state === "failed", "the status says the build failed");
  own.close();

  const team = await stream(BUILD, mem);
  check(team.status === 200, "a member of the owner's team can watch too");
  team.close();
  const adminView = await stream(BUILD, admin);
  check(adminView.status === 200, "the Mayfly admin can watch any preview");
  adminView.close();
  check((await stream("/api/environments/env-ravi/logs/stream?source=build", admin)).status === 200, "including another client's");

  const usage = await api("/api/environments/env-asha/usage", asha);
  check(usage.status === 200 && Array.isArray(usage.json?.samples) && usage.json.everySeconds === 30, "the owner can read CPU and memory readings", usage.json);
  const app = await api("/api/environments/env-asha/logs", asha);
  check(app.status === 409 && app.json?.code === "unavailable", "app output for a preview that isn't running says so", app.json);
  const appStream = await stream("/api/environments/env-asha/logs/stream?source=app", asha);
  check(appStream.events.find((e) => e.event === "status")?.data.state === "unavailable", "a live app log of a stopped preview says it isn't running");
  appStream.close();

  // Six at once per person, then 429.
  await sleep(200);
  const held = [];
  for (let i = 0; i < 6; i += 1) held.push(await stream(BUILD, asha));
  check(held.every((s) => s.status === 200), "six live logs can be open at once");
  const seventh = await stream(BUILD, asha);
  check(seventh.status === 429, "a seventh is refused", seventh.status);
  for (const s of held) s.close();
  await sleep(300);
  const again = await stream(BUILD, asha);
  check(again.status === 200, "closing them frees the places again");
  again.close();

  // Card numbers: a visitor no longer gets other clients' previews.
  const resources = await api("/api/resources");
  check(resources.status === 200, "the card numbers still answer for visitors");

  console.log(`\n${passed} live log checks passed.`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  // Wait for the server to be gone: while it closes it can still write to data/, and then the folder can't be removed.
  if (mayfly.exitCode == null && mayfly.signalCode == null) {
    const gone = new Promise((resolve) => mayfly.once("exit", resolve));
    mayfly.kill();
    await Promise.race([gone, sleep(10_000)]);
  }
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

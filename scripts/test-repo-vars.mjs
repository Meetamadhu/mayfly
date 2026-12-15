/**
 * Variables and secrets a client sets for their own repositories, over HTTP: the owner and team admins can list and
 * save them; plain members, visitors, other sites and other clients can't; values are never sent back, never stored
 * or logged in plain text, and a blank value keeps the saved one; the admin's other settings stay; changes are
 * logged on the account by name only.
 * Run: npm run build && node scripts/test-repo-vars.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13052.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13052;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = randomBytes(24).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const SECRET = `sk_test_${randomBytes(12).toString("hex")}`;
const SECRET2 = `pw_${randomBytes(12).toString("hex")}`;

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
];
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({
    environments: [],
    users,
    repoOwners: { "acme/website": "u-asha", "ravi/app": "u-ravi" },
    // The Mayfly team already set a size and a command before start for Asha's repository.
    previewSettings: { "acme/website": { size: "large", vars: [], beforeStart: "npm run migrate", updatedAt: now } },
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
    PREVIEW_REPOS: "acme/website,ravi/app",
    MAYFLY_ADMIN_TOKEN: ADMIN,
    MAYFLY_SESSION_SECRET: SESSION_SECRET,
    MAYFLY_SECRETS_KEY: randomBytes(32).toString("hex"),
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
const adm = sessionCookie("u-adm");
const mem = sessionCookie("u-mem");
const ravi = sessionCookie("u-ravi");
const URL = "/api/repos/acme/website/vars";

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  check((await api("GET", URL)).status === 401, "visitors can't list variables");
  check((await api("PUT", URL, { vars: [{ name: "A", value: "x" }] })).status === 401, "visitors can't save them");
  const empty = await api("GET", URL, undefined, asha);
  check(empty.status === 200 && empty.json.vars.length === 0 && empty.json.keyConfigured === true, "the owner sees an empty list", empty.json);

  const saved = await api("PUT", URL, { vars: [{ name: "STRIPE_KEY", value: SECRET }, { name: "NEXT_PUBLIC_API", value: "https://api.test", build: true }] }, asha);
  check(saved.status === 200 && saved.json.vars.map((v) => v.name).join() === "STRIPE_KEY,NEXT_PUBLIC_API", "the owner saves two variables", saved.json);
  check(!saved.text.includes(SECRET) && !saved.text.includes("https://api.test"), "the answer has no values");
  check(saved.json.vars.every((v) => v.readable && !("value" in v)), "the list shows names, not values", saved.json.vars);
  const listed = await api("GET", URL, undefined, adm);
  check(listed.status === 200 && !listed.text.includes(SECRET) && listed.json.vars[1].build === true, "a team admin lists them without values", listed.json);

  const state1 = await readFile(path.join(root, "data", "state.json"), "utf8");
  check(!state1.includes(SECRET), "the state file holds no plain value");
  const repoSettings = JSON.parse(state1).previewSettings["acme/website"];
  check(repoSettings.size === "large" && repoSettings.beforeStart === "npm run migrate", "the Mayfly team's other settings stay", repoSettings);

  const kept = await api("PUT", URL, { vars: [{ name: "STRIPE_KEY" }, { name: "DB_PASSWORD", value: SECRET2 }], size: "small", beforeStart: "curl evil" }, adm);
  check(kept.status === 200 && kept.json.vars.map((v) => v.name).join() === "STRIPE_KEY,DB_PASSWORD", "a team admin keeps one, adds one, removes one", kept.json);
  const state2 = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8")).previewSettings["acme/website"];
  check(state2.vars[0].value === repoSettings.vars[0].value, "a blank value keeps the saved one");
  check(state2.size === "large" && state2.beforeStart === "npm run migrate", "clients can't change size or the command before start", state2);

  check((await api("GET", URL, undefined, mem)).status === 403, "a plain member can't list them");
  check((await api("PUT", URL, { vars: [] }, mem)).status === 403, "a plain member can't save them");
  check((await api("GET", URL, undefined, ravi)).status === 404, "another client can't list them");
  check((await api("PUT", URL, { vars: [] }, ravi)).status === 404, "another client can't save them");
  check((await api("GET", "/api/repos/ravi/app/vars", undefined, asha)).status === 404, "the owner can't reach another client's repository");
  check((await api("GET", "/api/repos/nobody/unknown/vars", undefined, asha)).json?.error === (await api("GET", "/api/repos/ravi/app/vars", undefined, asha)).json?.error, "a taken repository looks the same as an unknown one");
  check((await api("PUT", URL, { vars: [] }, asha, { origin: "https://evil.example" })).status === 403, "another site can't save");
  check((await api("PUT", URL, { vars: [{ name: "MAYFLY_SECRETS_KEY", value: "x" }] }, asha)).status === 400, "reserved names are refused");
  check((await api("PUT", URL, { vars: [{ name: "NEW_ONE" }] }, asha)).status === 400, "a new variable needs a value");
  check((await api("PUT", URL, "not json", asha)).status === 400, "a body that isn't a list is refused");

  const admView = await api("GET", "/api/preview-settings", undefined, undefined, admin);
  const row = admView.json.settings.find((s) => s.repository === "acme/website");
  check(row && row.vars.length === 2 && !admView.text.includes(SECRET) && !admView.text.includes(SECRET2), "the Mayfly admin sees the names too, never values", row);

  const entries = (await api("GET", "/api/team/activity", undefined, asha)).json.entries.map((e) => `${e.kind}|${e.by}|${e.detail}`);
  check(entries.includes("vars_changed|Asha|acme/website: added STRIPE_KEY, NEXT_PUBLIC_API"), "the first save is logged by name", entries);
  check(entries.includes("vars_changed|Adm|acme/website: added DB_PASSWORD; removed NEXT_PUBLIC_API"), "the second save is logged by name", entries);
  check(!JSON.stringify(entries).includes(SECRET) && !log.includes(SECRET) && !log.includes(SECRET2), "no value reaches the activity log or the server log");
  check((await api("GET", "/api/team/activity", undefined, ravi)).json.entries.length === 0, "another client doesn't see the log");

  const cleared = await api("PUT", URL, { vars: [] }, asha);
  check(cleared.status === 200 && cleared.json.vars.length === 0, "removing everything clears the list");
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

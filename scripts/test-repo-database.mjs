/**
 * The database for each preview that a client sets for their own repositories, over HTTP: the owner and team admins
 * can see and save it; plain members, visitors, other sites and other clients can't; only kinds the server can make
 * are offered and accepted; clients can't name a template database (it could be another client's) but can keep the
 * Mayfly team's; the name can't clash with a variable; the admin's other settings stay; changes are logged.
 * Run: npm run build && node scripts/test-repo-database.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13054. No database server is needed: nothing is
 * provisioned until a preview starts.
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
    repoOwners: { "acme/website": "u-asha", "acme/shop": "u-asha", "ravi/app": "u-ravi" },
    // The Mayfly team already set a size and a command before start for Asha's repository.
    previewSettings: {
      "acme/website": { size: "large", vars: [{ name: "API_KEY", value: "v1.a.b.c", build: false, updatedAt: now }], beforeStart: "npm run migrate", updatedAt: now },
      "acme/shop": { vars: [], database: { kind: "postgres", envName: "DATABASE_URL", seed: "template", template: "shop_seed" }, updatedAt: now },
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
    PREVIEW_REPOS: "acme/website,acme/shop,ravi/app",
    // Postgres and MySQL can be made on this server; MongoDB can't.
    PREVIEW_DB_POSTGRES_URL: "postgres://admin:pw@127.0.0.1:1/postgres",
    PREVIEW_DB_MYSQL_URL: "mysql://root:pw@127.0.0.1:1/",
    PREVIEW_DB_MONGO_URL: "",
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
const URL = "/api/repos/acme/website/database";
const SEED = "CREATE TABLE users (id int, name text);\nINSERT INTO users VALUES (1, 'Test user');";
const stateNow = async () => JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  check((await api("GET", URL)).status === 401, "visitors can't see the database settings");
  check((await api("PUT", URL, { database: { kind: "postgres" } })).status === 401, "visitors can't save them");
  const first = await api("GET", URL, undefined, asha);
  check(first.status === 200 && first.json.database === null, "the owner sees no database yet", first.json);
  check(JSON.stringify(first.json.available) === JSON.stringify(["postgres", "mysql"]), "only kinds the server can make are offered", first.json.available);

  const saved = await api("PUT", URL, { database: { kind: "mysql", seed: "script", script: SEED } }, asha);
  check(saved.status === 200 && saved.json.database.kind === "mysql" && saved.json.database.envName === "DATABASE_URL", "the owner turns on MySQL with test data", saved.json);
  check(saved.json.database.script === SEED, "the test data comes back to the owner");
  let repo = (await stateNow()).previewSettings["acme/website"];
  check(repo.size === "large" && repo.beforeStart === "npm run migrate" && repo.vars.length === 1 && repo.vars[0].value === "v1.a.b.c", "the other settings stay", repo);

  check((await api("GET", URL, undefined, adm)).json?.database?.kind === "mysql", "a team admin sees it");
  const changed = await api("PUT", URL, { database: { kind: "postgres", envName: "PG_URL", seed: "empty" } }, adm);
  check(changed.status === 200 && changed.json.database.kind === "postgres" && changed.json.database.envName === "PG_URL" && !changed.json.database.script, "a team admin switches to an empty Postgres", changed.json);

  check((await api("GET", URL, undefined, mem)).status === 403, "a plain member can't see it");
  check((await api("PUT", URL, { database: null }, mem)).status === 403, "a plain member can't change it");
  check((await api("GET", URL, undefined, ravi)).status === 404, "another client can't see it");
  check((await api("PUT", URL, { database: null }, ravi)).status === 404, "another client can't change it");
  check((await api("PUT", "/api/repos/ravi/app/database", { database: { kind: "postgres" } }, asha)).status === 404, "the owner can't change another client's repository");
  check((await api("PUT", URL, { database: null }, asha, { origin: "https://evil.example" })).status === 403, "another site can't save");

  const template = await api("PUT", URL, { database: { kind: "postgres", seed: "template", template: "ravi_customers" } }, asha);
  check(template.status === 400 && /Mayfly team/.test(template.json.error), "a client can't copy a database by name", template.json);
  check((await api("PUT", URL, { database: { kind: "mongo" } }, asha)).status === 400, "a kind the server can't make is refused");
  check((await api("PUT", URL, { database: { kind: "postgres", envName: "API_KEY" } }, asha)).status === 400, "the name can't clash with a variable");
  check((await api("PUT", URL, { database: { kind: "postgres", envName: "MAYFLY_SECRETS_KEY" } }, asha)).status === 400, "reserved names are refused");
  check((await api("PUT", URL, { database: { kind: "postgres", seed: "script", script: "  " } }, asha)).status === 400, "test data can't be blank");
  check((await api("PUT", URL, { database: { kind: "postgres", seed: "script", script: "x".repeat(256 * 1024 + 1) } }, asha)).status === 400, "test data has a size limit");
  check((await api("PUT", URL, "nope", asha)).status === 400, "a body without settings is refused");
  check((await api("PUT", "/api/repos/acme/website/vars", { vars: [{ name: "PG_URL", value: "x" }] }, asha)).status === 400, "a variable can't take the database's name");

  // The Mayfly team's template on another repository: the client can keep it, not change it.
  const shop = await api("GET", "/api/repos/acme/shop/database", undefined, asha);
  check(shop.json?.database?.seed === "template" && shop.json.database.template === "shop_seed", "the owner sees the team's template", shop.json);
  check((await api("PUT", "/api/repos/acme/shop/database", { database: { kind: "postgres", envName: "DB", seed: "template", template: "shop_seed" } }, asha)).status === 200, "and can keep it");
  check((await api("PUT", "/api/repos/acme/shop/database", { database: { kind: "postgres", seed: "template", template: "other_db" } }, asha)).status === 400, "but not point it elsewhere");

  const admView = await api("GET", "/api/preview-settings", undefined, undefined, admin);
  const row = admView.json.settings.find((s) => s.repository === "acme/website");
  check(row?.database?.kind === "postgres" && row.database.envName === "PG_URL", "the Mayfly admin sees the client's choice", row);

  const off = await api("PUT", URL, { database: null }, asha);
  check(off.status === 200 && off.json.database === null, "the owner turns it off");
  repo = (await stateNow()).previewSettings["acme/website"];
  check(!("database" in repo) && repo.size === "large", "it's gone from the settings, the rest stays", repo);

  const entries = (await api("GET", "/api/team/activity", undefined, asha)).json.entries.map((e) => `${e.kind}|${e.by}|${e.detail}`);
  check(entries.includes("database_changed|Asha|acme/website: turned on MySQL (DATABASE_URL, test data)"), "turning it on is logged", entries);
  check(entries.includes("database_changed|Adm|acme/website: changed to Postgres (PG_URL, empty)"), "a change is logged", entries);
  check(entries.includes("database_changed|Asha|acme/website: turned off the Postgres database"), "turning it off is logged", entries);
  check(!JSON.stringify(entries).includes("Test user") && !log.includes("Test user"), "test data isn't copied into the logs");
  check((await api("GET", "/api/team/activity", undefined, ravi)).json.entries.length === 0, "another client doesn't see the log");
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

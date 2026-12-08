/**
 * Admin → Accounts repository stats over HTTP: GET /api/admin/accounts gives each listed repository its live preview
 * count and this month's awake hours and cost (weighted by size, Standard rate); stats follow a repository when the
 * admin moves or frees it; clients can't read them.
 * Run: npm run build && node scripts/test-repo-stats.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13046.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13046;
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

const nowIso = new Date().toISOString();
const month = nowIso.slice(0, 7);
const otherMonth = month === "2020-01" ? "2020-02" : "2020-01";
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: nowIso },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: nowIso },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: nowIso, teamOwnerId: "u-asha" },
];
const later = new Date(Date.now() + 7 * 86400000).toISOString();
const env = (id, repository, prNumber, status) => ({
  id, repository, prNumber, sha: "abc1234", branch: "feature", status, deploymentId: null, url: null,
  createdAt: nowIso, updatedAt: nowIso, expiresAt: later, lastActiveAt: nowIso, destroyedAt: status === "destroyed" ? nowIso : null,
  destroyReason: status === "destroyed" ? "closed" : null, error: null, updateGeneration: 0, comments: [], sleep: "asleep",
});
const environments = [
  env("e1", "Acme/Web", 1, "ready"),
  env("e2", "acme/web", 2, "ready"),
  env("e3", "acme/web", 3, "destroyed"),
  env("e4", "ravi/app", 7, "ready"),
];
const usage = {
  month, asleepSeconds: 0, awakeSeconds: 0, lastSampleAt: nowIso,
  days: {
    [`${month}-01`]: { awakeSeconds: 7200, asleepSeconds: 0, repos: { "acme/web": { awakeSeconds: 7200, asleepSeconds: 0, awakeWeighted: 7200 } } },
    [`${month}-02`]: { awakeSeconds: 5400, asleepSeconds: 0, repos: {
      "acme/web": { awakeSeconds: 1800, asleepSeconds: 0, awakeWeighted: 3600 },
      "loose/repo": { awakeSeconds: 3600, asleepSeconds: 0 },
    } },
    [`${otherMonth}-15`]: { awakeSeconds: 36000, asleepSeconds: 0, repos: { "acme/web": { awakeSeconds: 36000, asleepSeconds: 0 } } },
  },
};
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({ environments, users, usage, repoOwners: { "acme/web": "u-asha", "ravi/app": "u-ravi" } }),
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
const listing = async (extra = admin) => (await api("GET", "/api/admin/accounts", undefined, undefined, extra)).json;

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const first = await listing();
  check(first.ok && first.repos && typeof first.repos === "object", "the admin accounts list includes repository stats", first);
  const web = first.repos["acme/web"];
  check(web?.previews === 2, "live previews are counted per repository (any letter case, destroyed ones left out)", web);
  // 2 h + 0.5 h awake this month; weighted 2 h + 1 h = 3 h at ₹3/hour = ₹9. Last month's 10 h don't count.
  check(web.awakeHours === 2.5 && web.monthCost === 9, "this month's awake hours and cost (weighted by size) are summed", web);
  check(first.repos["ravi/app"]?.previews === 1 && first.repos["ravi/app"].monthCost === 0, "a repository with no awake time costs nothing", first.repos["ravi/app"]);
  const asha = first.users.find((u) => u.id === "u-asha");
  check(asha?.repositories.includes("acme/web"), "the owner's repositories are listed", asha);

  // Move a repository to another client: its stats follow it.
  const moved = await api("PUT", "/api/admin/repo-owners", { repository: "acme/web", userId: "u-ravi" }, undefined, admin);
  check(moved.status === 200, "the admin can move a repository to another client", moved.json);
  const second = await listing();
  const ravi = second.users.find((u) => u.id === "u-ravi");
  check(ravi.repositories.includes("acme/web") && !second.users.find((u) => u.id === "u-asha").repositories.includes("acme/web"), "the moved repository shows on the new account", second.users);
  check(second.repos["acme/web"]?.monthCost === 9, "its stats are still reported after the move", second.repos["acme/web"]);

  // Free it: it shows among the unowned repositories with its stats.
  const freed = await api("PUT", "/api/admin/repo-owners", { repository: "acme/web", userId: null }, undefined, admin);
  check(freed.status === 200, "the admin can free a repository", freed.json);
  const third = await listing();
  check(!third.users.some((u) => u.repositories.includes("acme/web")), "a freed repository belongs to no account", third.users);
  check(third.repos["acme/web"]?.previews === 2, "the freed repository still has its stats", third.repos);

  check((await api("GET", "/api/admin/accounts", undefined, sessionCookie("u-asha"))).status === 401, "clients can't read the stats");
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

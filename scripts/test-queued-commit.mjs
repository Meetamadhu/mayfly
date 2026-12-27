/**
 * A commit pushed while a pull request's first build is still running must not be lost: it is kept and built next.
 * Also: only the newest waiting commit is built, closing the pull request drops it, it survives a first build that
 * fails and a restart, and going back to the commit being built cancels it.
 * Run: npm run build && node scripts/test-queued-commit.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13061/18861. Run it on a dev machine, not where
 * Mayfly is live. MONGODB_URI is ignored, so it never touches the real database.
 */
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, "data");
const aside = path.join(root, `data-before-queued-${process.pid}`);
const MOCK_PORT = 18861;
const PORT = 13061;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = randomBytes(16).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const BUILD_MS = 1500;

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

// ---- mock GitHub: remembers the commit statuses ----
const statuses = [];
let statusDelay = 0;
const mock = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const found = /\/statuses\/([0-9a-f]+)$/.exec(new URL(req.url || "/", "http://x").pathname);
    if (req.method === "POST" && found) statuses.push({ sha: found[1], ...JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    if (found) await sleep(statusDelay);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(req.method === "GET" && /comments/.test(req.url || "") ? [] : { id: 1, login: "mayfly-bot" }));
  });
});
await new Promise((resolve) => mock.listen(MOCK_PORT, "127.0.0.1", resolve));

let log = "";
let mayfly = null;
async function startMayfly(extra = {}) {
  log = "";
  mayfly = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      MONGODB_URI: " ",
      DEPLOYER: "fake",
      PREVIEW_FAKE_DELAY_MS: String(BUILD_MS),
      PREVIEW_RUNTIME: "process",
      PREVIEW_BASE_URL: BASE,
      DEMO_PREVIEW: "",
      PREVIEW_REPOS: "",
      REAPER_INTERVAL_MS: "600000",
      MAYFLY_ADMIN_TOKEN: ADMIN,
      GITHUB_TOKEN: "test",
      GITHUB_API_URL: `http://127.0.0.1:${MOCK_PORT}`,
      GITHUB_WEBHOOK_SECRET: SECRET,
      ALERT_WEBHOOK_URL: "",
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (c) => (log += c));
  mayfly.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 100; i += 1) {
    if (/Mayfly ready/.test(log)) return;
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  throw new Error(`Mayfly did not start:\n${log}`);
}
async function stopMayfly() {
  if (!mayfly || mayfly.exitCode != null) return;
  const exited = new Promise((resolve) => mayfly.once("exit", resolve));
  mayfly.kill("SIGTERM");
  await exited;
}

const sha = (letter) => letter.repeat(40);
async function hook(action, pr, commit, extra = {}) {
  const body = JSON.stringify({
    action,
    repository: { full_name: "acme/web" },
    pull_request: {
      number: pr,
      title: extra.title ?? "Change",
      labels: (extra.labels ?? []).map((name) => ({ name })),
      user: { login: "asha" },
      head: { sha: commit, ref: "feat/x", repo: { full_name: "acme/web" } },
    },
  });
  const res = await fetch(`${BASE}/api/webhooks/github`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": "pull_request",
      "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`,
    },
    body,
  });
  return { status: res.status, body: await res.json() };
}
async function previews(pr) {
  const state = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  return state.environments.filter((env) => env.prNumber === pr);
}
async function until(pr, test, what, ms = 12_000) {
  const end = Date.now() + ms;
  let list = [];
  while (Date.now() < end) {
    list = await previews(pr);
    if (test(list)) return list;
    await sleep(100);
  }
  throw new Error(`FAIL: timed out waiting for ${what} → ${JSON.stringify(list.map(({ status, sha: at, nextPush }) => ({ status, at, nextPush })))}\n${log}`);
}
const readyAt = (commit) => (list) => list.at(-1)?.status === "ready" && list.at(-1)?.sha === commit;

let exitCode = 0;
await rename(dataDir, aside).catch(() => {});
try {
  await startMayfly();

  // One commit during the first build.
  check((await hook("opened", 1, sha("a"))).status === 200, "a pull request starts its first build");
  const pushed = await hook("synchronize", 1, sha("b"));
  check(pushed.status === 200 && pushed.body.action === "queued", "a commit pushed during it is accepted and kept", pushed);
  const waiting = () => statuses.some((s) => s.sha === sha("b") && s.state === "pending" && /^Waiting/.test(s.description));
  for (let i = 0; i < 10 && !waiting(); i += 1) await sleep(100);
  check(waiting(), "GitHub shows that commit as waiting");
  let list = await until(1, readyAt(sha("b")), "the second commit's preview");
  check(list.length === 1 && !list[0].nextPush, "it is built next, in the same preview, and nothing is left waiting", list);

  // Several commits: only the newest is built. Labels changed while it waits are kept.
  await hook("opened", 2, sha("a"));
  await hook("synchronize", 2, sha("b"));
  await hook("synchronize", 2, sha("c"));
  await hook("labeled", 2, sha("c"), { labels: ["keep-preview"] });
  list = await until(2, readyAt(sha("c")), "the newest commit's preview");
  check(!(list[0].events ?? []).some((e) => e.type === "updated" && e.detail === sha("b").slice(0, 8)), "of several commits, only the newest is built");
  check(list[0].labels?.includes("keep-preview"), "a label added while it waits is not lost", list[0].labels);

  // Closing the pull request drops the waiting commit.
  await hook("opened", 3, sha("a"));
  await hook("synchronize", 3, sha("b"));
  await hook("closed", 3, sha("b"));
  await sleep(BUILD_MS * 3);
  list = await previews(3);
  check(list.length === 1 && list[0].status === "destroyed" && !list[0].nextPush, "closing the pull request drops the waiting commit", list);

  // Back to the commit that is being built: nothing more to build.
  await hook("opened", 4, sha("a"));
  await hook("synchronize", 4, sha("b"));
  await hook("synchronize", 4, sha("a"));
  await until(4, readyAt(sha("a")), "the first commit's preview");
  await sleep(BUILD_MS * 2);
  list = await previews(4);
  check(list[0].sha === sha("a") && list[0].status === "ready", "going back to the commit being built cancels the waiting one", list);
  await stopMayfly();

  // Mayfly restarts in the middle of a first build: the build is lost, so the preview is removed as stuck, and the
  // waiting commit then gets a preview of its own.
  await rm(dataDir, { recursive: true, force: true });
  await startMayfly({ PREVIEW_FAKE_DELAY_MS: "60000" });
  await hook("opened", 5, sha("a"));
  await hook("synchronize", 5, sha("b"));
  await stopMayfly();
  const file = path.join(dataDir, "state.json");
  const state = JSON.parse(await readFile(file, "utf8"));
  for (const env of state.environments) if (env.prNumber === 5) env.updatedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await writeFile(file, JSON.stringify(state));
  await startMayfly({ REAPER_INTERVAL_MS: "1000" });
  list = await until(5, readyAt(sha("b")), "a preview of the waiting commit after a restart");
  check(list.length === 2 && list[0].destroyReason === "stuck", "a restart during the first build doesn't lose the waiting commit", list.map((env) => env.status));
  await stopMayfly();

  // The first build fails (this repository isn't allowed). The slow GitHub reply leaves time to push meanwhile.
  await rm(dataDir, { recursive: true, force: true });
  await startMayfly({ DEPLOYER: "process", PREVIEW_RUNTIME: "docker", PREVIEW_REPOS: "acme/other", DOCKER_HOST: "tcp://127.0.0.1:9" });
  statusDelay = 1000;
  await hook("opened", 6, sha("a"));
  check((await hook("synchronize", 6, sha("b"))).body.action === "queued", "a commit waits for a first build that will fail");
  list = await until(6, (l) => l.length === 2 && l.every((env) => env.status === "failed"), "the waiting commit to be tried");
  check(list[1].sha === sha("b"), "it is still tried after that build fails");

  console.log(`\n${passed} checks passed.`);
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await stopMayfly();
  mock.close();
  await rm(dataDir, { recursive: true, force: true });
  await rename(aside, dataDir).catch(() => {});
}
process.exit(exitCode);

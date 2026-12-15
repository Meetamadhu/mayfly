/**
 * A website and its backend in one preview, end to end, with stand-ins for docker and git (scripts/fixtures): the
 * repository's preview settings name both folders; each pull request builds both from the same commit, starts both
 * containers, sends the backend path to the backend and everything else to the website on one address, gives the
 * website's server code the backend's address, runs the command before start in the backend, and removes both
 * containers and images with the preview.
 * Run: npm run build && node scripts/test-fullstack.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13023. Run it on a dev machine, not where Mayfly is
 * live. MONGODB_URI is ignored, so it never touches the real database.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13023;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const SECRET = `s3cret-${randomBytes(6).toString("hex")}`;

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

const bin = await mkdtemp(path.join(os.tmpdir(), "mayfly-fake-docker-"));
await symlink(path.join(root, "scripts", "fixtures", "fake-docker.mjs"), path.join(bin, "docker"));
await symlink(path.join(root, "scripts", "fixtures", "fake-git.mjs"), path.join(bin, "git"));
await chmod(path.join(root, "scripts", "fixtures", "fake-docker.mjs"), 0o755);
await chmod(path.join(root, "scripts", "fixtures", "fake-git.mjs"), 0o755);
const dockerLog = path.join(bin, "calls.jsonl");

let log = "";
let mayfly = null;
async function startMayfly() {
  mayfly = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      PREVIEW_FAKE_DOCKER_LOG: dockerLog,
      PREVIEW_FAKE_DOCKER_WATCH: "API_KEY",
      PREVIEW_FAKE_GIT_FOLDERS: "frontend,backend",
      PORT: String(PORT),
      MONGODB_URI: " ",
      PREVIEW_RUNTIME: "docker",
      DOCKER_HOST: "",
      PREVIEW_BASE_URL: BASE,
      DEMO_PREVIEW: "",
      PREVIEW_REPOS: "acme/shop,acme/plain,acme/broken",
      PREVIEW_FAKE_DOCKER_FAIL: "acme-broken-5-backend",
      ALLOW_SIMULATOR: "true",
      REAPER_INTERVAL_MS: "1000",
      MAYFLY_ADMIN_TOKEN: ADMIN,
      MAYFLY_SECRETS_KEY: randomBytes(32).toString("hex"),
      GITHUB_TOKEN: "",
      GITHUB_WEBHOOK_SECRET: randomBytes(8).toString("hex"),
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

const admin = { authorization: `Bearer ${ADMIN}`, origin: BASE };
async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...admin, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}
async function allEnvs() {
  return (await api("GET", "/api/environments")).json.environments;
}
async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}\n${log.slice(-2000)}`);
}
async function calls() {
  try {
    return (await readFile(dockerLog, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
/** A request through the preview's address: which image answered, on which path, and what it saw. */
async function visit(pathname) {
  const page = await fetch(`${BASE}/p/acme/shop/12${pathname}`, { headers: { accept: "application/json", "x-mayfly-admin": ADMIN } });
  if (!/json/.test(page.headers.get("content-type") ?? "")) return null;
  return { image: page.headers.get("x-fake-image"), path: page.headers.get("x-fake-path"), seen: await page.json() };
}
const runOf = async (name) => (await calls()).filter((c) => c.args[0] === "run" && c.args.includes(name)).at(-1);

await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
try {
  await startMayfly();
  const URL_ = "/api/preview-settings/acme/shop";

  const same = await api("PUT", URL_, { vars: [], folder: "frontend", apiFolder: "frontend/" });
  check(same.status === 400 && /same as the website/.test(same.json.error), "the backend can't be the website's folder", same.json);
  const slash = await api("PUT", URL_, { vars: [], apiFolder: "backend", apiPath: "/" });
  check(slash.status === 400 && /can't be \//.test(slash.json.error), "the backend path can't be /", slash.json);

  const saved = await api("PUT", URL_, {
    vars: [{ name: "API_KEY", value: SECRET }],
    folder: "frontend",
    apiFolder: "backend",
    apiPath: "/api/",
    beforeStart: "node migrate.js",
  });
  check(saved.status === 200, "the website and backend folders are saved", saved.json);
  const view = saved.json.settings.find((s) => s.repository === "acme/shop");
  check(view.folder === "frontend" && view.apiFolder === "backend" && view.apiPath === null, "the page sees both folders; /api is the default", view);

  const sha = "c".repeat(40);
  const opened = await api("POST", "/api/events", { action: "opened", repository: "acme/shop", prNumber: 12, branch: "feat/cart", sha });
  check(opened.status === 200, "a pull request opens a preview", opened.json);
  await waitFor(async () => (await allEnvs()).find((e) => e.prNumber === 12 && e.status === "ready"), "the preview to be ready");

  const builds = (await calls()).filter((c) => c.args[0] === "build");
  const siteTag = "mayfly-pr-acme-shop-12:cccccccc";
  const apiTag = "mayfly-pr-acme-shop-12-backend:cccccccc";
  const siteBuild = builds.find((b) => b.args.includes(siteTag));
  const apiBuild = builds.find((b) => b.args.includes(apiTag));
  check(builds.length === 2 && Boolean(siteBuild) && Boolean(apiBuild), "both are built from the same commit, with their own tags", builds.map((b) => b.args));
  check(siteBuild.cwd.endsWith(`${path.sep}frontend`) && apiBuild.cwd.endsWith(`${path.sep}backend`), "each from its own folder", [siteBuild.cwd, apiBuild.cwd]);

  const before = (await calls()).find((c) => c.args[0] === "run" && c.args.includes("--entrypoint"));
  check(Boolean(before) && before.args[before.args.indexOf("--entrypoint") + 2] === apiTag, "the command before start runs in the backend", before?.args);

  const home = await waitFor(() => visit("/"), "the website to answer");
  check(home.image === siteTag && home.path === "/", "the home page comes from the website", home);
  const items = await visit("/api/items?page=2");
  check(items.image === apiTag && items.path === "/api/items?page=2", "requests under /api go to the backend, path kept as it is", items);
  const exact = await visit("/api");
  check(exact.image === apiTag, "/api itself goes to the backend", exact);
  const near = await visit("/apiary");
  check(near.image === siteTag, "/apiary is the website's (only /api and below go to the backend)", near);
  check(items.seen.API_KEY === SECRET && home.seen.API_KEY === SECRET, "both get the repository's variables", { items, home });

  const site = await runOf(siteTag);
  const backend = await runOf(apiTag);
  check(site.args.includes("PREVIEW_API_URL=http://10.88.0.5:3000"), "the website's server code gets the backend's address on Docker's network", site.args);
  check(site.args.includes("PREVIEW_API_PATH=/api"), "and the backend path", site.args);
  const publishes = backend.args.flatMap((arg, i) => (backend.args[i - 1] === "-p" ? [arg] : []));
  check(publishes.length === 1 && publishes[0].startsWith("127.0.0.1:"), "the backend is published on this machine only", publishes);
  const order = (await calls()).filter((c) => c.args[0] === "run" && c.args.includes("-p"));
  check(order.findIndex((c) => c.args.includes(apiTag)) < order.findIndex((c) => c.args.includes(siteTag)), "the backend starts first", order.map((c) => c.args.at(-1)));
  const siteName = site.args[site.args.indexOf("--name") + 1];
  const apiName = backend.args[backend.args.indexOf("--name") + 1];
  check(/^mayfly-app-\d+$/.test(siteName) && apiName === siteName.replace("mayfly-app-", "mayfly-api-"), "the containers are named after the same port", [siteName, apiName]);
  check(backend.args.includes("--read-only") && backend.args.includes("--cap-drop") && backend.args[backend.args.indexOf("--memory") + 1] === site.args[site.args.indexOf("--memory") + 1], "the backend has the same limits as the website", backend.args);
  check(!backend.args.some((arg) => arg.includes(SECRET)), "no value is on the backend's command line", backend.args);

  const plain = await api("POST", "/api/events", { action: "opened", repository: "acme/plain", prNumber: 3, branch: "x", sha: "d".repeat(40) });
  check(plain.status === 200, "a repository without a backend still opens", plain.json);
  await waitFor(async () => (await allEnvs()).find((e) => e.prNumber === 3 && e.status === "ready"), "the plain preview");
  await waitFor(async () => {
    const page = await fetch(`${BASE}/p/acme/plain/3/api/x`, { headers: { accept: "application/json", "x-mayfly-admin": ADMIN } });
    return page.headers.get("x-fake-image") === "mayfly-pr-acme-plain-3:dddddddd";
  }, "the plain app to answer /api itself");
  const plainRun = await runOf("mayfly-pr-acme-plain-3:dddddddd");
  check(!plainRun.args.some((arg) => arg.startsWith("PREVIEW_API_")) && !(await calls()).some((c) => c.args.includes("mayfly-pr-acme-plain-3-backend:dddddddd")), "it gets no backend", plainRun.args);

  const brokenSaved = await api("PUT", "/api/preview-settings/acme/broken", { vars: [], folder: "frontend", apiFolder: "backend" });
  check(brokenSaved.status === 200, "another repository with a backend", brokenSaved.json);
  await api("POST", "/api/events", { action: "opened", repository: "acme/broken", prNumber: 5, branch: "y", sha: "e".repeat(40) });
  const broken = await waitFor(async () => (await allEnvs()).find((e) => e.prNumber === 5 && e.status === "failed"), "the broken preview to fail");
  check(/The backend \(backend\/\) didn't build/.test(broken.error) && /missing script: build/.test(broken.error), "a backend that doesn't build fails the preview and says why", broken.error);
  const brokenCalls = await calls();
  check(brokenCalls.some((c) => c.args[0] === "rmi" && c.args.includes("mayfly-pr-acme-broken-5:eeeeeeee")), "the website's image from that commit isn't left behind", brokenCalls.filter((c) => c.args[0] === "rmi"));
  check(!brokenCalls.some((c) => c.args[0] === "run" && c.args.includes("mayfly-pr-acme-broken-5:eeeeeeee")), "and nothing was started", null);

  const shop = (await allEnvs()).find((e) => e.prNumber === 12);
  const closed = await api("POST", `/api/environments/${shop.id}?action=destroy&wait=1`);
  check(closed.status === 200, "the preview is removed", closed.json);
  const after = await calls();
  check(after.some((c) => c.args[0] === "rm" && c.args.includes(siteName) && c.args.includes(apiName)), "both containers are removed", after.filter((c) => c.args[0] === "rm"));
  check(after.some((c) => c.args[0] === "rmi" && c.args.includes(siteTag)) && after.some((c) => c.args[0] === "rmi" && c.args.includes(apiTag)), "both images are removed", after.filter((c) => c.args[0] === "rmi"));

  for (const e of await allEnvs()) if (e.status !== "destroyed") await api("POST", `/api/environments/${e.id}?action=destroy&wait=1`);
  console.log(`\n${passed} checks passed`);
} catch (error) {
  console.error(error.message ?? error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly();
  await rm(path.join(root, "data"), { recursive: true, force: true });
  await rm(bin, { recursive: true, force: true });
}

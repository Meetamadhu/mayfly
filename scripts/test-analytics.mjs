/**
 * Admin → Analytics from end to end: visits, sources and errors sent by a visitor's browser are counted; bots, other
 * sites, the admin and signed-in pages are not; a new account's source is saved once;
 * only an admin can read the report; the counts survive a restart; and no address or email is saved with them.
 * Run: npm run build && node scripts/test-analytics.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13097. MONGODB_URI is ignored.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13097;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");
const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

await rm(path.join(root, "data"), { recursive: true, force: true });

let mayfly = null;
async function start() {
  let log = "";
  mayfly = spawn(process.execPath, ["dist/server.js"], {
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
      GITHUB_TOKEN: "",
      GITHUB_WEBHOOK_SECRET: "",
      SMTP_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (c) => (log += c));
  mayfly.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 150 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
}
async function stop() {
  if (mayfly && mayfly.exitCode == null) {
    const exited = new Promise((resolve) => mayfly.once("exit", resolve));
    mayfly.kill("SIGTERM");
    await exited;
  }
  mayfly = null;
}

async function api(method, url, body, headers = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    redirect: "manual",
    headers: { origin: BASE, "user-agent": BROWSER, ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})), res };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const report = async (range = 7) => (await api("GET", `/api/admin/analytics?range=${range}`, undefined, admin)).json;

try {
  await start();

  check((await api("GET", "/api/admin/analytics")).status === 401, "signed out, the report is refused");
  const page = await api("GET", "/admin/analytics");
  check(page.status === 307 && page.res.headers.get("location")?.startsWith("/signin?tab=admin"), "signed out, the page goes to the admin sign-in", page.status);
  const empty = await report();
  check(empty.ok && empty.visits.now === 0 && empty.days.length === 7, "with nothing counted the report is all zeros", empty);

  const visit = await api("POST", "/api/site/visit", { page: "/", first: true, ref: "www.linkedin.com", utm: "" });
  check(visit.status === 204, "a visit is taken", visit.status);
  await api("POST", "/api/site/visit", { page: "/pricing?email=asha@example.com" });
  await api("POST", "/api/site/visit", { page: "/", first: true, ref: "", utm: "diwali-post" });
  let now = await report();
  check(now.visits.now === 2 && now.views.now === 3, "two visits and three page views", now);
  check(now.sources.map((s) => s.source).sort().join() === "LinkedIn,diwali-post", "each under its source", now.sources);

  for (const [what, body, headers] of [
    ["another site", { page: "/", first: true }, { origin: "https://evil.example" }],
    ["a bot", { page: "/", first: true }, { "user-agent": "Googlebot/2.1" }],
    ["the admin", { page: "/", first: true }, admin],
    ["a signed-in page", { page: "/board", first: true }, {}],
    ["a made-up page", { page: "/nope", first: true }, {}],
  ]) {
    const res = await api("POST", "/api/site/visit", body, headers);
    check(res.status === 204 && (await report()).views.now === 3, `${what} isn't counted`, res.status);
  }

  await api("POST", "/api/site/error", { page: "/join/secret-token", message: "TypeError: cart is undefined for asha@example.com" });
  await api("POST", "/api/site/error", { page: "/join/secret-token", message: "TypeError: cart is undefined for asha@example.com" });
  now = await report();
  check(now.errors.now === 2 && now.errorList.length === 1 && now.errorList[0].count === 2, "the same error twice is one entry", now.errorList);
  check(now.errorList[0].where === "/join" && now.errorList[0].message.includes("[email]"), "without the token or the email", now.errorList);

  // A new account, whose owner came from LinkedIn.
  check((await api("POST", "/api/account/source", { ref: "linkedin.com" })).status === 401, "signed out, no source can be saved");
  await api("POST", "/api/auth/signup", { name: "Asha Rao", email: "asha@example.com", password: "correct horse" });
  const signIn = await api("POST", "/api/auth/password", { email: "asha@example.com", password: "correct horse" });
  const cookie = (signIn.res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.startsWith("mayfly_user="));
  check(Boolean(cookie), "the new account signs in", signIn.json);
  check((await api("POST", "/api/account/source", { ref: "linkedin.com" }, { cookie, origin: "https://evil.example" })).status === 403, "another site can't set it");
  check((await api("POST", "/api/account/source", { ref: "linkedin.com" }, { cookie })).status === 200, "its source is saved");
  await api("POST", "/api/account/source", { ref: "google.com" }, { cookie });
  now = await report();
  check(now.signups.now === 1 && now.sources.find((s) => s.source === "LinkedIn")?.signups === 1, "once: a second one changes nothing", now.sources);
  check(now.funnel.signups === 1 && now.funnel.connected === 0 && now.funnel.paid === 0, "and it is at the start of the funnel", now.funnel);
  const session = await api("GET", "/api/auth/session", undefined, { cookie });
  check(!JSON.stringify(session.json).includes("LinkedIn"), "the client isn't shown it");

  const rated = await api("POST", "/api/account/feedback", { rating: 4, comment: "Good" }, { cookie });
  check(rated.status < 300 && (await report()).rating.average === 4, "feedback sets the average rating", rated.json);

  await stop();
  const file = await readFile(path.join(root, "data", "site-stats.json"), "utf8");
  check(!/asha|example\.com|127\.0\.0\.1|secret-token|Chrome/.test(file), "nothing about a person is in the saved numbers", file);
  await start();
  now = await report();
  check(now.views.now === 3 && now.errors.now === 2, "the counts are still there after a restart", now.views);

  for (let i = 0; i < 80; i += 1) await api("POST", "/api/site/visit", { page: "/" });
  check((await report()).views.now === 63, "one address can't add more than 60 views a minute", (await report()).views);

  console.log(`\n${passed} checks passed`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await stop();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

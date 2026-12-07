/**
 * Create account: "Sign up with GitHub" for a GitHub account that already has a Mayfly account says so instead of
 * signing in; a first sign-up creates the account; plain GitHub sign-in still works; creating an account by email for
 * an address that already has one is refused; email + password accounts: create, sign in, wrong password, duplicates.
 * Mock GitHub OAuth (web + API).
 * Run: npm run build && node scripts/test-signup.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13033/18791.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13033;
const GH_PORT = 18791;
const BASE = `http://127.0.0.1:${PORT}`;
const GH = `http://127.0.0.1:${GH_PORT}`;

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

// ---- mock GitHub OAuth ----
const gh = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://x");
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  req.resume();
  req.on("end", () => {
    if (req.method === "POST" && url.pathname === "/login/oauth/access_token") return send(200, { access_token: "tok" });
    if (url.pathname === "/user") return send(200, { id: 4242, login: "octo", name: "Octo Cat", avatar_url: null });
    if (url.pathname === "/user/emails") return send(200, [{ email: "octo@example.com", primary: true, verified: true }]);
    send(404, {});
  });
});
await new Promise((resolve) => gh.listen(GH_PORT, "127.0.0.1", resolve));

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
    MAYFLY_ADMIN_TOKEN: randomBytes(32).toString("hex"),
    MAYFLY_SESSION_SECRET: randomBytes(24).toString("hex"),
    GITHUB_OAUTH_CLIENT_ID: "client",
    GITHUB_OAUTH_CLIENT_SECRET: "secret",
    GITHUB_WEB_URL: GH,
    GITHUB_API_URL: GH,
    // A mail target that is never reached: an existing email is refused before any email is sent.
    SMTP_URL: "smtp://127.0.0.1:1",
    REPORT_EMAIL_FROM: "mayfly@example.com",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (c) => (log += c));
mayfly.stderr.on("data", (c) => (log += c));

function cookies(res) {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
}

/** Runs the GitHub round trip; returns where it ends and whether a user session was set. */
async function github(signup) {
  const start = await fetch(`${BASE}/api/auth/github?next=/board${signup ? "&signup=1" : ""}`, { redirect: "manual" });
  const to = new URL(start.headers.get("location"));
  const jar = cookies(start).join("; ");
  const back = await fetch(`${BASE}/api/auth/github/callback?code=abc&state=${encodeURIComponent(to.searchParams.get("state"))}`, {
    redirect: "manual",
    headers: { cookie: jar },
  });
  return { location: back.headers.get("location") || "", session: cookies(back).some((c) => c.startsWith("mayfly_user=")) };
}

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const first = await github(true);
  check(first.session && first.location === "/board", "the first GitHub sign-up creates the account and signs in", first);
  const again = await github(true);
  check(!again.session && again.location.includes("already%20exists") && again.location.includes("new=1"), "signing up again with the same GitHub account says the account already exists", again);
  const plain = await github(false);
  check(plain.session && plain.location === "/board", "plain GitHub sign-in still works for that account", plain);

  const post = (body) =>
    fetch(`${BASE}/api/auth/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  const taken = await post({ email: "octo@example.com", name: "Octo", create: true, next: "/board" });
  const takenBody = await taken.json();
  check(taken.status === 409 && takenBody.code === "exists", "creating an account by email for an address that has one is refused", takenBody);

  // Email + password accounts (work without any email set up).
  const json = (path, body, headers = {}) =>
    fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, ...headers }, body: JSON.stringify(body) });
  const weak = await json("/api/auth/signup", { name: "Asha", email: "asha@example.com", password: "short" });
  check(weak.status === 400, "a password under 8 characters is refused");
  const made = await json("/api/auth/signup", { name: "Asha Rao", email: "Asha@Example.com", password: "correct horse", next: "/billing" });
  const madeBody = await made.json();
  const madeCookie = cookies(made).find((c) => c.startsWith("mayfly_user="));
  check(made.status === 201 && madeBody.next === "/billing" && madeCookie, "creating an account with a password signs in at once", madeBody);
  const me = await (await fetch(`${BASE}/api/auth/session`, { headers: { cookie: madeCookie } })).json();
  check(me.signedIn && me.user.name === "Asha Rao" && me.user.email === "asha@example.com" && !("passwordHash" in me.user), "the new account is signed in and its password hash is never sent", me);
  const dup = await json("/api/auth/signup", { email: "asha@example.com", password: "another one" });
  check(dup.status === 409, "the same email can't make a second account");
  const dupGh = await json("/api/auth/signup", { email: "octo@example.com", password: "another one" });
  check(dupGh.status === 409, "an email that already signed up with GitHub can't make a password account");
  const wrong = await json("/api/auth/password", { email: "asha@example.com", password: "wrong password" });
  check(wrong.status === 401 && cookies(wrong).every((c) => !c.startsWith("mayfly_user=")), "a wrong password doesn't sign in");
  const noPw = await json("/api/auth/password", { email: "octo@example.com", password: "anything at all" });
  check(noPw.status === 401, "a GitHub account has no password to sign in with");
  const right = await json("/api/auth/password", { email: "ASHA@example.com", password: "correct horse", next: "/board" });
  const rightBody = await right.json();
  check(right.status === 200 && rightBody.ok && cookies(right).some((c) => c.startsWith("mayfly_user=")), "the right password signs in", rightBody);
  const methods = await (await fetch(`${BASE}/api/auth/methods`)).json();
  check(methods.password === true, "the sign-in page is told passwords are available", methods);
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
  gh.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
console.log(`\n${passed} passed`);

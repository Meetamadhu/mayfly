/**
 * Create account: "Sign up with GitHub" for a GitHub account that already has a Mayfly account says so instead of
 * signing in; a first sign-up creates the account; plain GitHub sign-in still works; creating an account by email for
 * an address that already has one is refused; email + password accounts: create, sign in, wrong password, duplicates;
 * changing a password when signed in, and an admin setting a new one for a client who forgot theirs.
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
const ADMIN = randomBytes(32).toString("hex");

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
    MAYFLY_ADMIN_TOKEN: ADMIN,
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
  check(!again.session && again.location.includes("already%20exists") && again.location.includes("tab=signup"), "signing up again with the same GitHub account says the account already exists, on the Sign up tab", again);
  const plain = await github(false);
  check(plain.session && plain.location === "/board", "plain GitHub sign-in still works for that account", plain);

  const post = (body) =>
    fetch(`${BASE}/api/auth/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  const taken = await post({ email: "octo@example.com", name: "Octo", create: true, next: "/board" });
  const takenBody = await taken.json();
  // With email set up, an address that has an account gets the same answer as a new one (the email says the rest),
  // so this form can't check who is a client. (This test's mail server is unreachable, so both fail the same way.)
  const newOne = await post({ email: "new-person@example.com", name: "New", create: true, next: "/board" });
  const freshBody = await newOne.json();
  check(
    taken.status === newOne.status && takenBody.code === freshBody.code && takenBody.code !== "exists",
    "creating an account by email answers the same whether or not the address has one",
    { takenBody, freshBody },
  );

  // Email + password accounts (work without any email set up).
  const json = (path, body, headers = {}) =>
    fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, ...headers }, body: JSON.stringify(body) });
  const weak = await json("/api/auth/signup", { name: "Asha", email: "asha@example.com", password: "short" });
  check(weak.status === 400, "a password under 8 characters is refused");
  const made = await json("/api/auth/signup", { name: "Asha Rao", email: "Asha@Example.com", password: "correct horse", next: "/billing" });
  const madeBody = await made.json();
  check(
    made.status === 201 && madeBody.ok && madeBody.created === true && madeBody.next === "/billing" && !("user" in madeBody),
    "creating an account with a password answers { ok, created, next }",
    madeBody,
  );
  check(cookies(made).every((c) => !c.startsWith("mayfly_user=")), "creating an account doesn't sign in", cookies(made));
  check(cookies(made).includes("mayfly_signed_up=password"), "creating an account leaves the one-time sign_up flag", cookies(made));
  check(!cookies(made).includes("mayfly_welcome=1"), "and is welcomed on the sign-in page, not again after signing in", cookies(made));
  const visitor = await fetch(`${BASE}/api/auth/session`);
  check(!(await visitor.json()).signedIn, "without signing in there is no session");
  check((await fetch(`${BASE}/api/billing`)).status === 401, "without signing in, billing (buying) needs sign-in");
  const firstIn = await json("/api/auth/password", { email: "asha@example.com", password: "correct horse", next: "/billing" });
  const firstInBody = await firstIn.json();
  const madeCookie = cookies(firstIn).find((c) => c.startsWith("mayfly_user="));
  check(firstIn.status === 200 && firstInBody.next === "/billing" && madeCookie, "the new account then signs in and goes to next", firstInBody);
  check(cookies(firstIn).every((c) => !c.startsWith("mayfly_signed_up=")), "signing in doesn't set the sign_up flag again", cookies(firstIn));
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
  check(me.hasPassword === true, "the session says the account has a password", me);

  // Change password while signed in.
  const notSignedIn = await json("/api/auth/password/change", { current: "correct horse", password: "new horse 123" });
  check(notSignedIn.status === 401, "changing a password needs a signed-in account");
  const badCurrent = await json("/api/auth/password/change", { current: "nope nope", password: "new horse 123" }, { cookie: madeCookie });
  check(badCurrent.status === 400 && (await badCurrent.json()).field === "current", "the current password must be right");
  const shortNew = await json("/api/auth/password/change", { current: "correct horse", password: "short" }, { cookie: madeCookie });
  check(shortNew.status === 400, "a new password under 8 characters is refused");
  const changed = await json("/api/auth/password/change", { current: "correct horse", password: "new horse 123" }, { cookie: madeCookie });
  check(changed.status === 200 && (await changed.json()).ok, "a signed-in user changes their password");
  check((await json("/api/auth/password", { email: "asha@example.com", password: "correct horse" })).status === 401, "the old password no longer works");
  check((await json("/api/auth/password", { email: "asha@example.com", password: "new horse 123" })).status === 200, "the new password signs in");

  // An admin sets a new password for a client who forgot theirs.
  const list = await (await fetch(`${BASE}/api/admin/accounts`, { headers: { authorization: `Bearer ${ADMIN}` } })).json();
  const asha = list.users.find((u) => u.email === "asha@example.com");
  check(Boolean(asha), "the admin list has the account", list.users);
  const noAdmin = await json(`/api/admin/accounts/${asha.id}/password`, { password: "admin set 456" }, { cookie: madeCookie });
  check(noAdmin.status === 401, "a client can't use the admin password reset");
  const adminWeak = await json(`/api/admin/accounts/${asha.id}/password`, { password: "short" }, { authorization: `Bearer ${ADMIN}` });
  check(adminWeak.status === 400, "the admin's new password must be 8+ characters too");
  const adminSet = await json(`/api/admin/accounts/${asha.id}/password`, { password: "admin set 456" }, { authorization: `Bearer ${ADMIN}` });
  check(adminSet.status === 200 && (await adminSet.json()).email === "asha@example.com", "an admin sets a new password");
  check((await json("/api/auth/password", { email: "asha@example.com", password: "admin set 456" })).status === 200, "the client signs in with the password the admin set");
  const missing = await json(`/api/admin/accounts/nobody-here/password`, { password: "admin set 456" }, { authorization: `Bearer ${ADMIN}` });
  check(missing.status === 404, "setting a password for an unknown account says so");

  // Sessions renew with use: a request near the end of the 30 minutes gets a fresh cookie; a fresh one doesn't.
  const fresh = await fetch(`${BASE}/api/auth/session`, { headers: { cookie: madeCookie } });
  check(cookies(fresh).every((c) => !c.startsWith("mayfly_user=")), "a just-issued session isn't renewed on every request");

  const methods = await (await fetch(`${BASE}/api/auth/methods`)).json();
  check(methods.password === true, "the sign-in page is told passwords are available", methods);

  // /signin is one page with Sign in, Sign up and Admin tabs; /admin/login forwards to the Admin tab.
  for (const address of ["/signin", "/signin?tab=signup&next=/pricing", "/signin?new=1", "/signin?tab=admin"]) {
    const page = await fetch(`${BASE}${address}`);
    const html = await page.text();
    check(
      page.status === 200 && html.includes('role="tablist"') && (html.match(/role="tab"/g) ?? []).length === 3 && />Sign up</.test(html) && />Admin</.test(html),
      `${address} shows the three tabs`,
      page.status,
    );
    check(!html.includes('href="/admin/login'), `${address} has no separate admin sign-in link`);
  }
  for (const [from, to] of [
    ["/admin/login", "/signin?tab=admin"],
    ["/admin/login?next=%2Fadmin%3Ftab%3Dpeople", "/signin?tab=admin&next=%2Fadmin%3Ftab%3Dpeople"],
    ["/admin/login?idle=1", "/signin?tab=admin&idle=1"],
  ]) {
    const old = await fetch(`${BASE}${from}`, { redirect: "manual" });
    check(old.status === 307 && old.headers.get("location") === to, `${from} forwards to the Admin tab`, [old.status, old.headers.get("location")]);
  }
  const gated = await fetch(`${BASE}/admin`, { redirect: "manual" });
  check(gated.headers.get("location") === "/signin?tab=admin&next=%2Fadmin", "/admin signed out goes to the Admin tab", gated.headers.get("location"));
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

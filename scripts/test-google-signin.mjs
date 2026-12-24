/**
 * Sign in with Google, against a mock Google: the button's address, first sign-up, signing in again, joining a Gmail
 * password account, refusing addresses Google doesn't answer for, forged or replayed answers, cancelling, two-step
 * accounts still asking for a code, and the page without Google set up.
 * Run: npm run build && node scripts/test-google-signin.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13093/18893.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateFile = path.join(root, "data", "state.json");
const PORT = 13093;
const GOOGLE_PORT = 18893;
const BASE = `http://127.0.0.1:${PORT}`;
const GOOGLE = `http://127.0.0.1:${GOOGLE_PORT}`;

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

// ---- mock Google: answers with whatever `claims` says, for the nonce of the latest sign-in ----
let claims = {};
let nonce = "";
let asked = null;
let tokenStatus = 200;
const google = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    asked = { type: req.headers["content-type"], form: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8"))) };
    const body = { iss: "https://accounts.google.com", aud: "client", exp: Math.floor(Date.now() / 1000) + 600, nonce, email_verified: true, ...claims };
    res.writeHead(tokenStatus, { "content-type": "application/json" });
    res.end(JSON.stringify(tokenStatus === 200 ? { id_token: `h.${Buffer.from(JSON.stringify(body)).toString("base64url")}.s` } : { error: "invalid_client" }));
  });
});
await new Promise((resolve) => google.listen(GOOGLE_PORT, "127.0.0.1", resolve));

let log = "";
let mayfly;
async function start(withGoogle) {
  log = "";
  mayfly = spawn(process.execPath, ["dist/server.js"], {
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
      GITHUB_OAUTH_CLIENT_ID: "",
      GITHUB_OAUTH_CLIENT_SECRET: "",
      GOOGLE_OAUTH_CLIENT_ID: withGoogle ? "client" : "",
      GOOGLE_OAUTH_CLIENT_SECRET: withGoogle ? "google-secret" : "",
      GOOGLE_AUTH_URL: `${GOOGLE}/auth`,
      GOOGLE_TOKEN_URL: `${GOOGLE}/token`,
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
  if (!mayfly || mayfly.exitCode != null) return;
  const gone = new Promise((resolve) => mayfly.once("exit", resolve));
  mayfly.kill();
  await Promise.race([gone, sleep(5000)]);
}

const cookies = (res) => (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
async function begin(query = "next=/billing") {
  const res = await fetch(`${BASE}/api/auth/google?${query}`, { redirect: "manual" });
  const to = new URL(res.headers.get("location"));
  nonce = to.searchParams.get("nonce");
  return { to, jar: cookies(res).join("; "), raw: res.headers.getSetCookie() };
}
async function finish(state, jar, extra = "code=abc") {
  const res = await fetch(`${BASE}/api/auth/google/callback?${extra}&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie: jar } });
  const set = cookies(res);
  return { location: decodeURIComponent(res.headers.get("location") || ""), session: set.find((c) => c.startsWith("mayfly_user=")), set };
}
async function signIn(who, query) {
  claims = who;
  const { to, jar } = await begin(query);
  return finish(to.searchParams.get("state"), jar);
}
const session = async (cookie) => (await fetch(`${BASE}/api/auth/session`, { headers: { cookie } })).json();
const post = (url, body) => fetch(BASE + url, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
const refused = (r) => !r.session && r.location.startsWith("/signin?error=");

const asha = { sub: "1001", email: "asha@gmail.com", name: "Asha Rao", picture: "https://lh3.googleusercontent.com/a" };

try {
  await rm(path.join(root, "data"), { recursive: true, force: true });
  await start(true);
  check((await (await fetch(`${BASE}/api/auth/methods`)).json()).google === true, "the sign-in page is told Google is set up");

  const { to, raw } = await begin();
  const q = Object.fromEntries(to.searchParams);
  check(to.href.startsWith(`${GOOGLE}/auth?`) && q.client_id === "client" && q.response_type === "code" && q.scope === "openid email profile" && q.redirect_uri === `${BASE}/api/auth/google/callback`, "the button goes to Google, asking only for name, email and picture", q);
  check(!to.href.includes("google-secret"), "the client secret never reaches the browser");
  check(raw.every((c) => /HttpOnly; SameSite=Lax; Path=\/api\/auth\/google/.test(c)), "the round trip's cookies are private to it", raw);

  const first = await signIn(asha, "next=/billing&signup=1");
  check(first.session && first.location === "/billing", "a first sign-up with Google makes the account, signs in and goes to next", first);
  check(first.set.includes("mayfly_signed_up=google"), "it counts as a Google sign-up");
  check(first.set.includes("mayfly_welcome=1"), "and is welcomed on the next page");
  check(asked.type.startsWith("application/x-www-form-urlencoded") && asked.form.client_secret === "google-secret" && asked.form.grant_type === "authorization_code", "the code is exchanged by the server");
  const me = await session(first.session);
  check(me.user.name === "Asha Rao" && me.user.email === "asha@gmail.com" && !JSON.stringify(me).includes("1001"), "the account has their name and email, and Google's id isn't sent to the browser", me);
  const again = await signIn(asha);
  check(again.session && (await session(again.session)).account.id === me.account.id && !again.set.some((c) => /^mayfly_(signed_up|welcome)=/.test(c)), "signing in again opens the same account, without another welcome");
  const twice = await signIn(asha, "next=/board&signup=1");
  check(refused(twice) && twice.location.includes("already exists") && twice.location.includes("tab=signup"), "signing up again says the account already exists", twice);

  // Joining accounts by email.
  await post("/api/auth/signup", { name: "Ravi", email: "ravi@gmail.com", password: "typed by anyone" });
  const ravi = await signIn({ sub: "2002", email: "ravi@gmail.com", name: "Ravi" });
  check(ravi.session, "a Gmail address with an unproven password account opens that account");
  check((await post("/api/auth/password", { email: "ravi@gmail.com", password: "typed by anyone" })).status === 401, "and the password someone typed on Sign up no longer works");
  await post("/api/auth/signup", { name: "Noor", email: "noor@corp.example", password: "noor password" });
  const noor = await signIn({ sub: "3003", email: "noor@corp.example", name: "Noor" });
  check(refused(noor) && noor.location.includes("Sign in the way you did before"), "an address Google doesn't answer for can't open an existing account", noor);
  check((await post("/api/auth/password", { email: "noor@corp.example", password: "noor password" })).status === 200, "whose password still works");
  check((await signIn({ sub: "3003", email: "noor@corp.example", hd: "corp.example" })).session, "the same address on Google Workspace can");
  check(refused(await signIn({ sub: "9999", email: "asha@gmail.com" })), "a different Google account can't take over an email that has one");

  // Answers that must be refused.
  for (const [what, bad] of [
    ["another app's", { aud: "other" }],
    ["another issuer's", { iss: "https://evil.example" }],
    ["an expired", { exp: 1 }],
    ["a replayed", { nonce: "old" }],
    ["an unverified email's", { email_verified: false }],
  ]) {
    check(refused(await signIn({ ...asha, ...bad })), `${what} answer is refused`);
  }
  claims = asha;
  const mine = await begin();
  const theirs = await begin();
  check(refused(await finish(mine.to.searchParams.get("state"), theirs.jar)), "a sign-in started in another browser is refused");
  check(refused(await finish(mine.to.searchParams.get("state"), "")), "so is one with no cookie");
  const cancel = await begin();
  check(refused(await finish(cancel.to.searchParams.get("state"), cancel.jar, "error=access_denied")), "cancelling at Google goes back to the sign-in page");
  tokenStatus = 401;
  check(refused(await signIn(asha)) && /Google sign-in failed invalid_client/.test(log), "wrong settings show on the page as a failed sign-in and in the log as the reason");
  tokenStatus = 200;
  const away = await signIn(asha, `next=${encodeURIComponent("https://evil.example")}`);
  check(away.session && away.location === "/board", "next can't lead to another site", away);

  // Two-step sign-in still applies.
  await stop();
  const saved = JSON.parse(await readFile(stateFile, "utf8"));
  const user = saved.users.find((item) => item.email === "asha@gmail.com");
  check(user.googleId === "1001", "Google's id is saved with the account");
  user.twoStep = { secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", enabledAt: new Date().toISOString(), recovery: [] };
  await writeFile(stateFile, JSON.stringify(saved));
  await start(true);
  const half = await signIn(asha);
  check(!half.session && half.location.startsWith("/signin/code"), "an account with two-step sign-in is still asked for its code", half);

  await stop();
  await start(false);
  check((await (await fetch(`${BASE}/api/auth/methods`)).json()).google === false, "without the settings, the page isn't told to show Google");
  const off = await fetch(`${BASE}/api/auth/google`, { redirect: "manual" });
  check(off.status === 302 && off.headers.get("location").startsWith("/signin?error="), "and the address says it isn't set up");
  console.log(`\n${passed} passed`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await stop();
  google.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

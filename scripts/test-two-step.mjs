/**
 * Two-step sign-in for the admin over HTTP: setup gives a secret, a right code turns it on, then the admin token alone
 * no longer signs a browser in (two_step_required), a wrong or reused code is refused, five wrong codes lock code
 * sign-in, the Authorization header still works for scripts, and turning it off needs a current code.
 * Run: npm run build && node scripts/test-two-step.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13047.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13047;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = randomBytes(24).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const KEY_SECRET = "testsecret_" + randomBytes(8).toString("hex");
const SECRETS_KEY = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(text) {
  let bits = 0, value = 0;
  const out = [];
  for (const char of text.replace(/\s/g, "")) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, offset = 0) {
  const step = Math.floor(Date.now() / 30000) + offset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, "0");
}
const wrong = (code) => String((Number(code) + 500000) % 1000000).padStart(6, "0");

await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [] }));

let log = "";
function start(extraEnv = {}) {
  const child = spawn(process.execPath, ["dist/server.js"], {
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
      MAYFLY_SECRETS_KEY: SECRETS_KEY,
      ...extraEnv,
      RAZORPAY_KEY_ID: "rzp_test_abcdefgh",
      RAZORPAY_KEY_SECRET: KEY_SECRET,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  return child;
}
let mayfly = start();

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
  return { status: res.status, json, text, type: res.headers.get("content-type") ?? "", disposition: res.headers.get("content-disposition") ?? "", setCookie: res.headers.get("set-cookie") ?? "" };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const signIn = (payload) => api("POST", "/api/admin/session", payload);

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  check((await signIn({ token: ADMIN })).status === 200, "with two-step off, the token alone signs in");
  check((await api("GET", "/api/admin/two-step")).status === 401, "visitors can't read the two-step setting");
  const status = (await api("GET", "/api/admin/two-step", undefined, undefined, admin)).json;
  check(status.ok && status.enabled === false, "two-step starts off", status);

  const setup = (await api("POST", "/api/admin/two-step/setup", undefined, undefined, admin)).json;
  check(setup.ok && /^[A-Z2-7 ]{32,}$/.test(setup.secret) && setup.otpauth.startsWith("otpauth://totp/") && setup.otpauth.includes("issuer=Mayfly"), "setup gives a secret and an authenticator link", setup);
  const secret = setup.secret.replace(/\s/g, "");
  check(setup.otpauth.includes(`secret=${secret}`), "the link carries the same secret");
  check((await signIn({ token: ADMIN })).status === 200, "setup alone doesn't turn it on");
  const bad = await api("POST", "/api/admin/two-step/confirm", { code: wrong(totp(secret)) }, undefined, admin);
  check(bad.status === 400 && bad.json.code === "two_step_wrong", "a wrong code doesn't turn it on", bad.json);
  const on = await api("POST", "/api/admin/two-step/confirm", { code: totp(secret) }, undefined, admin);
  check(on.status === 200 && on.json.enabled === true, "a right code turns it on", on.json);
  check((await api("GET", "/api/admin/two-step", undefined, undefined, admin)).json.enabled === true, "the setting reads as on");
  check((await api("POST", "/api/admin/two-step/setup", undefined, undefined, admin)).status === 409, "setup is refused while it is on");

  const tokenOnly = await signIn({ token: ADMIN });
  check(tokenOnly.status === 401 && tokenOnly.json.code === "two_step_required", "now the token alone asks for a code", tokenOnly.json);
  const wrongToken = await signIn({ token: "nope", code: totp(secret, 1) });
  check(wrongToken.status === 401 && wrongToken.json.code === "unauthorized", "a wrong token is refused before the code is looked at", wrongToken.json);
  const wrongCode = await signIn({ token: ADMIN, code: wrong(totp(secret, 1)) });
  check(wrongCode.status === 401 && wrongCode.json.code === "two_step_wrong", "a wrong code is refused", wrongCode.json);
  const good = await api("POST", "/api/admin/session", { token: ADMIN, code: totp(secret, 1).replace(/(\d{3})/, "$1 ") });
  check(good.status === 200, "token plus a current code signs in (spaces in the code are fine)", good.json);
  const reused = await signIn({ token: ADMIN, code: totp(secret, 1) });
  check(reused.status === 401 && reused.json.code === "two_step_wrong", "the same code can't be used twice", reused.json);
  check((await api("GET", "/api/admin/accounts", undefined, undefined, admin)).status === 200, "the token in the Authorization header still works for scripts on the server");

  // The secret is saved encrypted, never as the base32 the app was given.
  const saved = await readFile(path.join(root, "data", "state.json"), "utf8");
  const savedSecret = JSON.parse(saved).adminTwoStep?.secret ?? "";
  check(savedSecret.startsWith("v1.") && !saved.includes(secret), "the two-step secret is saved encrypted", savedSecret.slice(0, 12));

  // From anywhere but the server itself (here: passed on by a proxy), the token alone no longer works.
  const remote = await api("GET", "/api/admin/accounts", undefined, undefined, { ...admin, "x-forwarded-for": "203.0.113.9" });
  check(remote.status === 401 && remote.json.code === "two_step_token", "the token alone is refused from outside the server", remote.json);
  const remoteHeader = await api("GET", "/api/admin/accounts", undefined, undefined, { "x-mayfly-admin": ADMIN, "x-forwarded-for": "203.0.113.9" });
  check(remoteHeader.status === 401, "the x-mayfly-admin header too", remoteHeader.json);

  // Someone with the token (and even the server's session secret) can't make an admin cookie without the code.
  const expiry = String(Math.floor(Date.now() / 1000) + 600);
  const forgedKeys = [
    createHash("sha256").update(`mayfly-session:${ADMIN}`).digest(),
    createHash("sha256").update([`mayfly-session:${ADMIN}`, `server:${SESSION_SECRET}`].join("\n")).digest(),
  ];
  let forgedWorked = false;
  for (const key of forgedKeys) {
    for (let version = 0; version < 6; version += 1) {
      const signed = version > 0 ? `${expiry}.v${version}` : expiry;
      const cookie = `mayfly_admin=${expiry}.${createHmac("sha256", key).update(signed).digest("hex")}`;
      if ((await api("GET", "/api/admin/accounts", undefined, cookie)).status === 200) forgedWorked = true;
    }
  }
  check(!forgedWorked, "an admin cookie worked out from the token alone is refused");
  const browserCookie = good.setCookie.split(";")[0];
  const viaBrowser = await api("GET", "/api/admin/accounts", undefined, browserCookie, { "x-forwarded-for": "203.0.113.9" });
  check(browserCookie.startsWith("mayfly_admin=") && viaBrowser.status === 200, "the cookie from signing in with a code works from anywhere", viaBrowser.status);

  const offWrong = await api("DELETE", "/api/admin/two-step", { code: "000000" === totp(secret) ? "111111" : "000000" }, undefined, admin);
  check(offWrong.status === 400, "turning it off needs a right code", offWrong.json);
  check((await api("DELETE", "/api/admin/two-step", {}, undefined)).status === 401, "visitors can't turn it off");
  // Steps up to now+1 were used; wait for the next 30-second step so a fresh code exists.
  const waitMs = 30000 - (Date.now() % 30000) + 50;
  await sleep(waitMs);
  const off = await api("DELETE", "/api/admin/two-step", { code: totp(secret, 1) }, undefined, admin);
  check(off.status === 200 && off.json.enabled === false, "a current code turns it off", off.json);
  check((await signIn({ token: ADMIN })).status === 200, "after turning off, the token alone signs in again");

  // Lockout: five wrong codes stop code sign-in for a while.
  const again = (await api("POST", "/api/admin/two-step/setup", undefined, undefined, admin)).json.secret.replace(/\s/g, "");
  check((await api("POST", "/api/admin/two-step/confirm", { code: totp(again) }, undefined, admin)).status === 200, "it can be set up again with a new secret");
  for (let i = 0; i < 5; i += 1) await signIn({ token: ADMIN, code: wrong(totp(again, 1)) });
  const locked = await signIn({ token: ADMIN, code: totp(again, 1) });
  check(locked.status === 429 && locked.json.code === "two_step_locked", "five wrong codes lock code sign-in", locked.json);

  // Lost phone: MAYFLY_ADMIN_TWO_STEP=off lets the token alone sign in and turn it off without a code.
  const exited = new Promise((resolve) => mayfly.once("exit", resolve));
  mayfly.kill("SIGTERM");
  await exited;
  log = "";
  mayfly = start({ MAYFLY_ADMIN_TWO_STEP: "off" });
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) await sleep(100);
  check((await signIn({ token: ADMIN })).status === 200, "with MAYFLY_ADMIN_TWO_STEP=off the token alone signs in");
  check((await api("GET", "/api/admin/two-step", undefined, undefined, admin)).json.switchedOff === true, "the setting says it is switched off on the server");
  const offNoCode = await api("DELETE", "/api/admin/two-step", {}, undefined, admin);
  check(offNoCode.status === 200 && offNoCode.json.enabled === false, "and two-step can be turned off without a code", offNoCode.json);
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

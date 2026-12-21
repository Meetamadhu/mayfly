/**
 * Two-step sign-in for clients over HTTP: a client turns it on with a code from an authenticator app and gets ten
 * recovery codes; from then on a password, an email link or a reset link only gets as far as the code page (no
 * sign-in cookie); the half-way cookie can't be used as a sign-in; a code from the app or a recovery code finishes
 * signing in, each only once; wrong codes are refused and five lock the account's codes; turning it off or making new
 * recovery codes needs a code; the admin can turn it off for a client who lost their phone, ending their sign-ins.
 * Run: npm run build && node scripts/test-client-two-step.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13054.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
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
const sha = (text) => createHash("sha256").update(text).digest("hex");

// Bo already has two-step on (a known secret and one recovery code) and an unused email sign-in link.
const BO_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const BO_RECOVERY = "abcde-fghjk";
const BO_LINK = randomBytes(32).toString("base64url");
const now = new Date().toISOString();
const state = {
  environments: [],
  users: [
    {
      id: "u-bo",
      name: "Bo",
      email: "bo@client.com",
      createdAt: now,
      twoStep: { secret: BO_SECRET, enabledAt: now, recovery: [sha(`mayfly-recovery:${BO_RECOVERY.replace("-", "")}`)] },
    },
  ],
  loginLinks: [{ hash: sha(BO_LINK), email: "bo@client.com", next: "/billing", expiresAt: new Date(Date.now() + 600000).toISOString() }],
};
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify(state));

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
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (chunk) => (log += chunk));
mayfly.stderr.on("data", (chunk) => (log += chunk));

/** The cookies a response sets, as { name: value } (cleared ones come back as ""). */
function cookiesOf(res) {
  const out = {};
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    out[pair.slice(0, eq).trim()] = pair.slice(eq + 1);
  }
  return out;
}

async function api(method, url, body, cookie, extra = {}) {
  const res = await fetch(BASE + url, {
    method,
    redirect: "manual",
    headers: { origin: BASE, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, cookies: cookiesOf(res), location: res.headers.get("location") ?? "" };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const userCookie = (res) => `mayfly_user=${res.cookies.mayfly_user}`;
const halfCookie = (res) => `mayfly_two_step=${res.cookies.mayfly_two_step}`;
const whoIs = async (cookie) => (await api("GET", "/api/auth/session", undefined, cookie)).json;

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  // Codes from the app are checked one 30-second step either side; start early in a step so +1 stays valid.
  if (Date.now() % 30000 > 15000) await sleep(30000 - (Date.now() % 30000) + 100);

  // Asha signs up, then turns two-step sign-in on.
  const signup = await api("POST", "/api/auth/signup", { name: "Asha", email: "asha@client.com", password: "asha-password-1" });
  check(signup.status === 201 && signup.json.created === true && !signup.cookies.mayfly_user, "Asha signs up (not signed in yet)", signup.json);
  const signIn = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-1" });
  check(signIn.status === 200 && signIn.cookies.mayfly_user, "Asha signs in", signIn.json);
  const first = userCookie(signIn);
  check((await api("GET", "/api/auth/two-step")).status === 401, "visitors can't read two-step settings");
  check((await api("GET", "/api/auth/two-step", undefined, first)).json.enabled === false, "two-step starts off");
  const setup = await api("POST", "/api/auth/two-step/setup", undefined, first);
  check(setup.status === 200 && /^[A-Z2-7 ]{32,}$/.test(setup.json.secret) && setup.json.otpauth.includes("asha%40client.com"), "setup gives a secret and an authenticator link with her email", setup.json);
  const secret = setup.json.secret.replace(/\s/g, "");
  const badConfirm = await api("POST", "/api/auth/two-step/confirm", { code: wrong(totp(secret)) }, first);
  check(badConfirm.status === 400, "a wrong code doesn't turn it on", badConfirm.json);
  const notYet = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-1" });
  check(notYet.status === 200 && !notYet.json.twoStep && notYet.cookies.mayfly_user, "setup alone doesn't change signing in", notYet.json);
  const on = await api("POST", "/api/auth/two-step/confirm", { code: totp(secret) }, first);
  check(on.status === 200 && on.json.enabled && on.json.recoveryCodes.length === 10, "a right code turns it on and gives ten recovery codes", on.json);
  const codes = on.json.recoveryCodes;
  check(codes.every((code) => /^[0-9a-z]{5}-[0-9a-z]{5}$/.test(code)) && new Set(codes).size === 10, "recovery codes look like xxxxx-xxxxx and differ");
  check((await whoIs(first)).signedIn === false, "sign-ins made before it was on end");
  const kept = `mayfly_user=${on.cookies.mayfly_user}`;
  check((await whoIs(kept)).signedIn === true, "the browser that turned it on stays signed in");
  const status = (await api("GET", "/api/auth/two-step", undefined, kept)).json;
  check(status.enabled && status.recoveryLeft === 10, "it reads as on with 10 recovery codes", status);
  check((await api("POST", "/api/auth/two-step/setup", undefined, kept)).status === 409, "setup is refused while it is on");
  check(!JSON.stringify((await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json).includes(secret), "the admin list never shows the secret");

  // Password sign-in now stops half-way.
  const half = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-1", next: "/billing" });
  check(half.status === 200 && half.json.twoStep === true && half.json.next === "/signin/code?next=%2Fbilling", "a password now leads to the code page", half.json);
  check(!half.cookies.mayfly_user && half.cookies.mayfly_two_step, "and sets only the half-way cookie, no sign-in", half.cookies);
  check(!half.json.user, "and says nothing about the account yet");
  check((await whoIs(halfCookie(half))).signedIn === false, "the half-way cookie doesn't sign in");
  check((await whoIs(`mayfly_user=${half.cookies.mayfly_two_step}`)).signedIn === false, "nor does its value used as a sign-in cookie");
  check((await api("GET", "/api/auth/repos", undefined, halfCookie(half))).status === 401, "nor does it reach account data");
  const noHalf = await api("POST", "/api/auth/two-step/verify", { code: totp(secret, 1) });
  check(noHalf.status === 401 && noHalf.json.code === "expired", "a code without the half-way cookie is refused", noHalf.json);
  const forged = await api("POST", "/api/auth/two-step/verify", { code: totp(secret, 1) }, `mayfly_two_step=${half.cookies.mayfly_two_step.replace(/.$/, (c) => (c === "0" ? "1" : "0"))}`);
  check(forged.status === 401 && forged.json.code === "expired", "a tampered half-way cookie is refused", forged.json);
  const reused = await api("POST", "/api/auth/two-step/verify", { code: totp(secret) }, halfCookie(half));
  check(reused.status === 401 && reused.json.code === "two_step_wrong", "the code that turned it on can't be used again", reused.json);
  const done = await api("POST", "/api/auth/two-step/verify", { code: totp(secret, 1).replace(/(\d{3})/, "$1 "), next: "/billing" }, halfCookie(half));
  check(done.status === 200 && done.json.next === "/billing" && done.cookies.mayfly_user && done.cookies.mayfly_two_step === "", "a fresh code signs in and clears the half-way cookie", done.json);
  check((await whoIs(userCookie(done))).signedIn === true, "and that browser is signed in");

  // Recovery codes work once each.
  const half2 = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-1" });
  const byRecovery = await api("POST", "/api/auth/two-step/verify", { code: codes[0].toUpperCase() }, halfCookie(half2));
  check(byRecovery.status === 200 && byRecovery.json.recoveryLeft === 9, "a recovery code signs in and says 9 are left", byRecovery.json);
  const half3 = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-1" });
  const recoveryAgain = await api("POST", "/api/auth/two-step/verify", { code: codes[0] }, halfCookie(half3));
  check(recoveryAgain.status === 401, "the same recovery code doesn't work twice", recoveryAgain.json);
  const signedInAsha = userCookie(byRecovery);

  // New recovery codes and turning off both need a code.
  check((await api("POST", "/api/auth/two-step/recovery", { code: "000000" === totp(secret) ? "111111" : "000000" }, signedInAsha)).status === 400, "new recovery codes need a right code");
  const fresh = await api("POST", "/api/auth/two-step/recovery", { code: codes[1] }, signedInAsha);
  check(fresh.status === 200 && fresh.json.recoveryCodes.length === 10 && !fresh.json.recoveryCodes.includes(codes[2]), "a recovery code makes ten new ones", fresh.json);
  const half4 = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-1" });
  check((await api("POST", "/api/auth/two-step/verify", { code: codes[2] }, halfCookie(half4))).status === 401, "the old recovery codes stop working");
  check((await api("DELETE", "/api/auth/two-step", { code: "abcde-abcde" }, signedInAsha)).status === 400, "turning it off needs a right code");
  check((await api("DELETE", "/api/auth/two-step", { code: fresh.json.recoveryCodes[0] })).status === 401, "visitors can't turn it off");

  // A reset link changes the password and signs nobody in: signing in again still asks for the code.
  const link = (await api("POST", "/api/admin/accounts/" + encodeURIComponent((await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users.find((u) => u.email === "asha@client.com").id) + "/reset-link", undefined, undefined, admin)).json.link;
  const reset = await api("POST", `/api/auth/reset/${new URL(link).searchParams.get("token")}`, { password: "asha-password-2" });
  check(reset.status === 200 && reset.json.next === "/signin?changed=1" && !reset.cookies.mayfly_user && !reset.cookies.mayfly_two_step, "a reset link sets the password, then sends the browser to sign in again", reset.json);
  check((await whoIs(signedInAsha)).signedIn === false, "and the reset ends other sign-ins");
  const halfReset = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-2" });
  check(halfReset.json.twoStep === true && !halfReset.cookies.mayfly_user, "signing in with the new password asks for the code", halfReset.json);
  const afterReset = await api("POST", "/api/auth/two-step/verify", { code: fresh.json.recoveryCodes[1] }, halfCookie(halfReset));
  check(afterReset.status === 200, "the code finishes that sign-in", afterReset.json);

  // An email link for Bo (two-step on) goes to the code page, keeping where it was going.
  const verify = await api("GET", `/api/auth/email/verify?token=${BO_LINK}`);
  check(verify.status === 302 && verify.location === "/signin/code?next=%2Fbilling" && !verify.cookies.mayfly_user && verify.cookies.mayfly_two_step, "an email link with two-step on goes to the code page", { location: verify.location, cookies: verify.cookies });
  const boDone = await api("POST", "/api/auth/two-step/verify", { code: BO_RECOVERY, next: "/billing" }, halfCookie(verify));
  check(boDone.status === 200 && boDone.json.recoveryLeft === 0, "Bo finishes with his recovery code", boDone.json);

  // Five wrong codes lock the account's codes.
  const half5 = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-2" });
  for (let i = 0; i < 5; i += 1) await api("POST", "/api/auth/two-step/verify", { code: wrong(totp(secret)) }, halfCookie(half5));
  const locked = await api("POST", "/api/auth/two-step/verify", { code: fresh.json.recoveryCodes[2] }, halfCookie(half5));
  check(locked.status === 429 && locked.json.code === "two_step_locked", "five wrong codes lock code sign-in", locked.json);

  // Lost phone: the admin turns it off.
  const list = (await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users;
  const asha = list.find((u) => u.email === "asha@client.com");
  check(asha.twoStep === true && !list.find((u) => u.email === "nobody") , "the admin list shows two-step is on", asha);
  const ashaNow = userCookie(afterReset);
  check((await api("DELETE", `/api/admin/accounts/${asha.id}/two-step`, undefined, ashaNow)).status === 401, "a client can't use the admin reset");
  const adminOff = await api("DELETE", `/api/admin/accounts/${asha.id}/two-step`, undefined, undefined, admin);
  check(adminOff.status === 200 && adminOff.json.enabled === false, "the admin turns it off", adminOff.json);
  check((await whoIs(ashaNow)).signedIn === false, "which ends her sign-ins");
  check((await api("POST", "/api/auth/two-step/verify", { code: fresh.json.recoveryCodes[3] }, halfCookie(half5))).status === 401, "and cancels any half-way sign-in");
  const plain = await api("POST", "/api/auth/password", { email: "asha@client.com", password: "asha-password-2" });
  check(plain.status === 200 && !plain.json.twoStep && plain.cookies.mayfly_user, "she signs in with her password alone again", plain.json);
  check((await api("GET", "/api/admin/accounts", undefined, undefined, admin)).json.users.find((u) => u.id === asha.id).twoStep === undefined, "the admin list shows it off");
  const activity = (await api("GET", `/api/admin/activity?account=${asha.id}`, undefined, undefined, admin)).json.entries.map((e) => e.kind);
  check(["two_step_on", "two_step_codes", "two_step_recovery_used", "two_step_reset"].every((kind) => activity.includes(kind)), "the account log records each change", activity);
  check((await api("DELETE", `/api/admin/accounts/nobody/two-step`, undefined, undefined, admin)).status === 404, "an unknown account is a 404");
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

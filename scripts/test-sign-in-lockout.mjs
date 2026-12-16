/**
 * Password sign-in limits can't be used to lock a client out: wrong passwords from one sender lock only that sender;
 * once wrong passwords from many senders lock the email, a browser that signed in to it before still gets in with
 * the right password, while a new browser waits. An unknown email and a wrong password answer the same way.
 * Run: npm run build && node scripts/test-sign-in-lockout.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13060.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13060;
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [] }));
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
    MAYFLY_ADMIN_TOKEN: randomBytes(32).toString("hex"),
    MAYFLY_SESSION_SECRET: randomBytes(24).toString("hex"),
    // Each test sender has its own address, as behind Caddy.
    TRUST_PROXY: "loopback",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (chunk) => (log += chunk));
mayfly.stderr.on("data", (chunk) => (log += chunk));

async function post(url, body, { from, cookie } = {}) {
  const res = await fetch(BASE + url, {
    method: "POST",
    headers: { origin: BASE, "content-type": "application/json", "x-forwarded-for": from ?? "198.51.100.1", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  const cookies = res.headers.getSetCookie?.() ?? [];
  return { status: res.status, json, cookies };
}
const EMAIL = "asha@client.com";
const PASSWORD = "a-long-right-password-1";
const signIn = (password, options) => post("/api/auth/password", { email: EMAIL, password }, options);

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const made = await post("/api/auth/signup", { email: EMAIL, password: PASSWORD, name: "Asha" }, { from: "203.0.113.10" });
  check(made.status === 201, "the client has an account", made.json);

  const first = await signIn(PASSWORD, { from: "203.0.113.10" });
  const device = first.cookies.find((line) => line.startsWith("mayfly_device="));
  check(first.status === 200 && Boolean(device), "signing in gives the browser a 'signed in here before' cookie", first.cookies);
  check(/Path=\/api\/auth/.test(device) && /HttpOnly/.test(device), "that cookie is HttpOnly and only sent to sign-in", device);
  const deviceCookie = device.split(";")[0];

  // One stranger: ten wrong passwords lock only that stranger.
  for (let i = 0; i < 10; i += 1) await signIn("wrong-password", { from: "192.0.2.1" });
  const strangerLocked = await signIn(PASSWORD, { from: "192.0.2.1" });
  check(strangerLocked.status === 429, "after ten wrong passwords that sender has to wait", strangerLocked.json);
  const ownerNewBrowser = await signIn(PASSWORD, { from: "203.0.113.20" });
  check(ownerNewBrowser.status === 200, "the client still signs in from another address", ownerNewBrowser.json);

  // Many strangers: wrong passwords from everyone lock the email for new browsers only.
  for (let i = 0; i < 25; i += 1) await signIn("wrong-password", { from: `192.0.2.${10 + i}` });
  const newBrowser = await signIn(PASSWORD, { from: "203.0.113.30" });
  check(newBrowser.status === 429, "after many wrong passwords from many senders, a new browser has to wait", newBrowser.json);
  const knownBrowser = await signIn(PASSWORD, { from: "203.0.113.31", cookie: deviceCookie });
  check(knownBrowser.status === 200, "a browser that signed in before still gets in with the right password", knownBrowser.json);
  const knownWrong = await signIn("wrong-password", { from: "203.0.113.32", cookie: deviceCookie });
  check(knownWrong.status === 401, "and a wrong password from it is still refused", knownWrong.json);
  const otherEmail = await post("/api/auth/password", { email: "ravi@other.com", password: "whatever-123" }, { from: "203.0.113.33", cookie: deviceCookie });
  check(otherEmail.status === 401 && otherEmail.json?.code === "wrong", "an unknown email answers exactly like a wrong password", otherEmail.json);
  const forged = await signIn(PASSWORD, { from: "203.0.113.34", cookie: `mayfly_device=${deviceCookie.split("=")[1].replace(/.$/, (c) => (c === "0" ? "1" : "0"))}` });
  check(forged.status === 429, "a changed cookie doesn't count as a known browser", forged.json);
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

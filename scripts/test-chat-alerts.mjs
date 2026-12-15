/**
 * Client chat alerts over HTTP (/api/chat-alerts): only the account owner can save, see (masked) or remove their
 * Discord / Slack webhook links; team admins and members get 403, visitors 401, the admin without a user session 400,
 * cross-site changes 403, and view-as is read-only. Bad links (anything not a real Discord / Slack webhook) are refused.
 * Send test needs a saved link. No message is actually sent (no network in tests).
 * Run: npm run build && node scripts/test-chat-alerts.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13051.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13051;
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

const now = "2026-12-01T10:00:00.000Z";
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  { id: "u-adm", name: "Adm", email: "adm@client.com", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
  { id: "u-mem", name: "Mem", email: "mem@client.com", createdAt: now, teamOwnerId: "u-asha" },
  { id: "u-ravi", name: "Ravi", email: "ravi@other.com", createdAt: now },
];
const DISCORD = "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-abcdefghij";
// A made-up link, built from parts so secret scanners don't take it for a real one.
const SLACK = ["https://hooks.slack.com/services", "T0ABCDEF1", "B0ABCDEF2", "abcdefghijklmnopqrstuvwx"].join("/");
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users, accounts: {} }));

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
  return { status: res.status, json, text };
}
const admin = { authorization: `Bearer ${ADMIN}` };
const asha = sessionCookie("u-asha");

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const empty = await api("GET", "/api/chat-alerts", undefined, asha);
  check(empty.status === 200 && empty.json.channels.discord.set === false && empty.json.channels.slack.set === false, "a new account has no chat alerts", empty.json);

  const saved = await api("PUT", "/api/chat-alerts", { channel: "discord", url: DISCORD }, asha);
  check(saved.status === 200 && saved.json.channels.discord.set === true && saved.json.channels.discord.shown === "discord.com/api/webhooks/1234…", "the owner saves a Discord link and sees it masked", saved.json);
  check(!saved.text.includes("AbCdEf"), "the saved link's token is never sent back");
  const slack = await api("PUT", "/api/chat-alerts", { channel: "slack", url: SLACK }, asha);
  check(slack.status === 200 && slack.json.channels.slack.set && slack.json.channels.discord.set, "the owner can use Slack and Discord together", slack.json);
  check(!(await api("GET", "/api/chat-alerts", undefined, asha)).text.includes("abcdefghijklmnop"), "GET never returns the Slack token");

  for (const url of ["http://127.0.0.1:3000/x", "https://169.254.169.254/latest/meta-data", "https://discord.com.evil.test/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz", SLACK]) {
    const bad = await api("PUT", "/api/chat-alerts", { channel: "discord", url }, asha);
    check(bad.status === 400 && bad.json.field === "discord", `a non-Discord link is refused: ${url.slice(0, 40)}`, bad.json);
  }
  check((await api("PUT", "/api/chat-alerts", { channel: "whatsapp", url: SLACK }, asha)).status === 400, "unknown channels are refused");

  const crossSite = await api("PUT", "/api/chat-alerts", { channel: "slack", url: SLACK }, asha, { origin: "https://evil.test" });
  check(crossSite.status === 403, "a cross-site change is refused", crossSite.json);
  for (const [who, cookie] of [["a team admin", sessionCookie("u-adm")], ["a member", sessionCookie("u-mem")]]) {
    const read = await api("GET", "/api/chat-alerts", undefined, cookie);
    const write = await api("PUT", "/api/chat-alerts", { channel: "discord", url: DISCORD }, cookie);
    check(read.status === 403 && write.status === 403 && !read.text.includes("discord.com/api"), `${who} can't see or change the owner's links`, read.json);
  }
  const other = await api("GET", "/api/chat-alerts", undefined, sessionCookie("u-ravi"));
  check(other.status === 200 && other.json.channels.discord.set === false, "another client sees only their own (none)", other.json);
  check((await api("GET", "/api/chat-alerts")).status === 401, "visitors get 401");
  check((await api("GET", "/api/chat-alerts", undefined, undefined, admin)).status === 400, "the admin's own alerts stay on ALERT_WEBHOOK_URL");

  const noLink = await api("POST", "/api/chat-alerts/slack/test", undefined, sessionCookie("u-ravi"));
  check(noLink.status === 400 && noLink.json.code === "not_set", "Send test needs a saved link", noLink.json);

  const removed = await api("DELETE", "/api/chat-alerts/discord", undefined, asha);
  check(removed.status === 200 && removed.json.channels.discord.set === false && removed.json.channels.slack.set === true, "Turn off removes one channel", removed.json);

  const state = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));
  check(state.accounts["u-asha"].chat.slack === SLACK && !state.accounts["u-asha"].chat.discord, "the link is stored on the account", state.accounts["u-asha"].chat);
  const activity = (state.accountLog ?? []).filter((entry) => entry.kind === "chat_alerts_changed").map((entry) => entry.detail);
  check(activity.includes("Discord alerts turned on") && activity.includes("Discord alerts turned off"), "changes show in the team activity", activity);

  const docs = await fetch(`${BASE}/docs/chat-alerts`);
  check(docs.status === 200 && (await docs.text()).includes("Discord and Slack alerts"), "the docs page is there");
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

/**
 * Contact us end to end: a visitor's message is saved and shown to admins only; JSON only (so other sites can't post
 * for their visitors); bad fields explained; the hidden bot field keeps nothing; the per-address limit; admins can
 * mark read and delete, but only with a matching Origin; messages survive a restart.
 * Run: npm run build && node scripts/test-contact.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13041. MONGODB_URI is ignored.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13041;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

let log = "";
let mayfly = null;
async function startMayfly() {
  log = "";
  mayfly = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), MONGODB_URI: " ", PREVIEW_RUNTIME: "process", PREVIEW_BASE_URL: BASE, DEMO_PREVIEW: "", PREVIEW_REPOS: "", MAYFLY_ADMIN_TOKEN: ADMIN, GITHUB_TOKEN: "", GITHUB_WEBHOOK_SECRET: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (c) => (log += c));
  mayfly.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 150; i += 1) {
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
async function api(method, url, body, headers = {}, raw = false) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": raw ? "text/plain" : "application/json" }) },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const send = (fields) => api("POST", "/api/contact", fields);

try {
  await startMayfly();

  const page = await fetch(`${BASE}/contact`);
  check(page.status === 200 && /Contact us/.test(await page.text()), "the Contact us page loads");
  const home = await (await fetch(`${BASE}/`)).text();
  check((home.match(/href="\/contact"/g) ?? []).length >= 2, "the home page links to it from the top bar and the footer");

  const ok = await send({ name: "Asha Rao", email: "asha@example.com", message: "We'd like a pilot for our team.", website: "" });
  check(ok.status === 200 && ok.json.ok === true, "a visitor's message is accepted", ok);

  const asText = await api("POST", "/api/contact", JSON.stringify({ name: "A", email: "a@b.co", message: "hello there!" }), {}, true);
  check(asText.status === 415, "a form posted as plain text (what another site could send) is refused", asText);

  const bad = await send({ name: "Bo", email: "nope", message: "hello there!" });
  check(bad.status === 400 && bad.json.field === "email" && /email address/.test(bad.json.error), "a bad email is explained", bad.json);

  const bot = await send({ name: "Bot", email: "bot@example.com", message: "buy cheap things now", website: "http://spam.example" });
  check(bot.status === 200, "the hidden bot field gets a normal answer");

  check((await api("GET", "/api/admin/messages")).status === 401, "messages are for admins only");
  const list = await api("GET", "/api/admin/messages", undefined, admin);
  check(list.status === 200 && list.json.messages.length === 1 && list.json.unread === 1, "the admin sees one unread message, and not the bot's", list.json);
  const m = list.json.messages[0];
  check(m.name === "Asha Rao" && m.email === "asha@example.com" && m.read === false, "with the visitor's name, email and message", m);
  check(m.kind === "contact" && !("rating" in m), "it's labelled a Contact message, with no rating", m);

  // 3 messages per address in 10 minutes (refused and bot messages don't count): the fourth waits.
  check((await send({ name: "C", email: "c@example.com", message: "second message here" })).status === 200, "a second message from the same address is fine");
  check((await send({ name: "D", email: "d@example.com", message: "third message here" })).status === 200, "and a third");
  const limited = await send({ name: "E", email: "e@example.com", message: "fourth message here" });
  check(limited.status === 429 && /try again/.test(limited.json.error), "after 3 in 10 minutes the address is asked to wait", limited);

  // A real signed-in browser session (cookie), then a change sent without the site's own Origin.
  const signIn = await fetch(`${BASE}/api/admin/session`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ token: ADMIN }) });
  const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0];
  check(signIn.status === 200 && cookie.includes("="), "an admin signs in with a session cookie");
  check((await api("GET", "/api/admin/messages", undefined, { cookie })).status === 200, "the cookie alone can read the messages");
  const noOrigin = await api("PATCH", `/api/admin/messages/${m.id}`, { read: true }, { cookie, origin: "https://evil.example" });
  check(noOrigin.status === 403, "a change from another site's page is refused, even with the admin's cookie", noOrigin);
  const read = await api("PATCH", `/api/admin/messages/${m.id}`, { read: true }, admin);
  check(read.status === 200, "the admin marks it read");
  check((await api("PATCH", `/api/admin/messages/${m.id}`, { read: "yes" }, admin)).status === 400, "only true or false is accepted for read");

  await stopMayfly();
  await startMayfly();
  const after = await api("GET", "/api/admin/messages", undefined, admin);
  check(after.json.messages.length === 3 && after.json.messages.find((x) => x.id === m.id)?.read === true, "messages and read marks survive a restart", after.json);

  check((await api("DELETE", `/api/admin/messages/${m.id}`)).status === 401, "deleting needs an admin");
  check((await api("DELETE", `/api/admin/messages/${m.id}`, undefined, admin)).status === 200, "the admin deletes it");
  check((await api("DELETE", `/api/admin/messages/${m.id}`, undefined, admin)).status === 404, "deleting it again says it's gone");
  const end = await api("GET", "/api/admin/messages", undefined, admin);
  check(end.json.messages.length === 2 && end.json.messages.every((x) => x.id !== m.id), "the other messages are still there", end.json);

  console.log(`\n${passed} checks passed`);
} catch (error) {
  console.error(error.message ?? error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

/**
 * Forgot password by email: with SMTP set, "Forgot your password?" emails a one-time link (1 hour). The answer is the
 * same for an unknown email, the link sets a new password and signs in, it works once, and using it settles an
 * account made on the Sign up form (the email's owner proved it). Without SMTP the form says to ask instead.
 * Run: npm run build && node scripts/test-forgot-password.mjs
 * Uses ./data (JSON state) and deletes it afterwards, ports 13063 and 13064 (fake mail server).
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13063;
const SMTP_PORT = 13064;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

/** A fake mail server on this machine that keeps every email it is given. */
const mails = [];
const smtp = net.createServer((socket) => {
  socket.setEncoding("utf8");
  socket.write("220 fake ESMTP ready\r\n");
  let buffer = "";
  let data = null;
  socket.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\r\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      if (data) {
        if (line === ".") {
          mails.push(data.join("\n"));
          data = null;
          socket.write("250 queued\r\n");
        } else data.push(line.startsWith("..") ? line.slice(1) : line);
        continue;
      }
      if (/^EHLO /.test(line)) socket.write("250-fake greets you\r\n250 8BITMIME\r\n");
      else if (/^(MAIL FROM|RCPT TO):/.test(line)) socket.write("250 ok\r\n");
      else if (line === "DATA") {
        data = [];
        socket.write("354 go ahead\r\n");
      } else if (line === "QUIT") socket.end("221 bye\r\n");
      else socket.write("500 what?\r\n");
    }
  });
  socket.on("error", () => {});
});
await new Promise((resolve) => smtp.listen(SMTP_PORT, "127.0.0.1", resolve));

const now = "2026-12-01T10:00:00.000Z";
const users = [
  { id: "u-asha", name: "Asha", email: "asha@client.com", createdAt: now },
  // Made on the Sign up form: nobody has shown yet that they own this email.
  { id: "u-meera", name: "Meera", email: "meera@client.com", createdAt: now, emailUnverified: true, passwordHash: "scrypt$00$00" },
  { id: "u-tara", name: "Tara", email: "tara@client.com", createdAt: now, emailUnverified: true, passwordHash: "scrypt$00$00" },
];

async function start(env) {
  await rm(path.join(root, "data"), { recursive: true, force: true });
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users }));
  let log = "";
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
      MAYFLY_SESSION_SECRET: randomBytes(24).toString("hex"),
      SMTP_URL: "",
      REPORT_EMAIL_FROM: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (child.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  return { child, log: () => log };
}

async function stop(server) {
  if (server && server.child.exitCode == null) {
    const exited = new Promise((resolve) => server.child.once("exit", resolve));
    server.child.kill("SIGTERM");
    await exited;
  }
}

async function api(method, url, body, extra = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { origin: BASE, ...(body === undefined ? {} : { "content-type": "application/json" }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json, cookies: res.headers.getSetCookie?.() ?? [] };
}

async function mailTo(address, count) {
  for (let i = 0; i < 50 && mails.filter((m) => m.includes(`To: ${address}`)).length < count; i += 1) await sleep(100);
  return mails.filter((m) => m.includes(`To: ${address}`));
}

/** The reset link in an email (its text is base64 after the headers). */
function linkIn(mail) {
  const body = Buffer.from(mail.split("\n\n").slice(1).join(""), "base64").toString("utf8");
  return body.match(/https?:\/\/\S+\/reset\?token=[\w-]+/)?.[0] ?? null;
}

let server = null;
try {
  // ---------- Without email set up ----------
  server = await start({});
  check((await api("GET", "/api/auth/methods")).json.email === false, "without SMTP the sign-in page doesn't offer email");
  const off = await api("POST", "/api/auth/forgot", { email: "asha@client.com" });
  check(off.status === 503 && off.json.code === "no_email" && /Contact us/.test(off.json.error), "without SMTP, Forgot password says to ask instead", off.json);
  await stop(server);

  // ---------- With email set up ----------
  server = await start({ SMTP_URL: `smtp://127.0.0.1:${SMTP_PORT}`, REPORT_EMAIL_FROM: "Mayfly <hello@mayfly.test>" });
  check((await api("GET", "/api/auth/methods")).json.email === true, "with SMTP the sign-in page offers email");
  check((await api("POST", "/api/auth/forgot", { email: "not an email" })).status === 400, "a bad address is refused");

  const unknown = await api("POST", "/api/auth/forgot", { email: "nobody@client.com" });
  const known = await api("POST", "/api/auth/forgot", { email: "Asha@Client.com" });
  check(unknown.status === 200 && known.status === 200 && JSON.stringify(unknown.json) === JSON.stringify(known.json), "the answer is the same whether or not the email has an account", [unknown.json, known.json]);
  check(!("devLink" in known.json), "the link is only in the email, never in the answer");

  const ashaMail = await mailTo("asha@client.com", 1);
  check(ashaMail.length === 1 && /Subject: Reset your Mayfly password/.test(ashaMail[0]), "Asha gets a reset email", ashaMail);
  await sleep(300);
  check(!mails.some((m) => m.includes("nobody@client.com")), "nothing is sent to an email without an account");
  const link = linkIn(ashaMail[0]);
  check(link?.startsWith(`${BASE}/reset?token=`), "the email holds a reset link on this server", link);
  const token = new URL(link).searchParams.get("token");

  const view = await api("GET", `/api/auth/reset/${token}`);
  const hours = (Date.parse(view.json.expiresAt) - Date.now()) / 3_600_000;
  check(view.status === 200 && view.json.name === "Asha" && hours > 0.9 && hours <= 1, "the emailed link is Asha's and lasts an hour", view.json);
  const done = await api("POST", `/api/auth/reset/${token}`, { password: "fresh horse staple" });
  check(done.status === 200 && done.json.next === "/signin?changed=1" && done.cookies.some((c) => c.startsWith("mayfly_user=;")), "Asha sets a new password and is sent to sign in again", done.json);
  check((await api("POST", `/api/auth/reset/${token}`, { password: "another one here" })).status === 404, "the link works only once");
  check((await api("POST", "/api/auth/password", { email: "asha@client.com", password: "fresh horse staple" })).status === 200, "the new password signs in");

  // An account made on the Sign up form becomes the email owner's once they use an emailed link.
  await api("POST", "/api/auth/forgot", { email: "meera@client.com" });
  const meeraMail = await mailTo("meera@client.com", 1);
  const meeraToken = new URL(linkIn(meeraMail[0])).searchParams.get("token");
  check((await api("POST", `/api/auth/reset/${meeraToken}`, { password: "meera owns this" })).status === 200, "Meera sets a password from her email");
  const saved = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));
  const meera = saved.users.find((u) => u.id === "u-meera");
  check(meera && !meera.emailUnverified, "using the emailed link proves Meera owns her email", meera);
  check((await api("POST", "/api/auth/password", { email: "meera@client.com", password: "meera owns this" })).status === 200, "Meera's new password signs in");

  // An admin-made link doesn't prove the email.
  const made = await api("POST", "/api/admin/accounts/u-tara/reset-link", undefined, { authorization: `Bearer ${ADMIN}` });
  const taraToken = new URL(made.json.link).searchParams.get("token");
  check((await api("POST", `/api/auth/reset/${taraToken}`, { password: "tara set this" })).status === 200, "an admin-made link still sets a password");
  const after = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8")).users.find((u) => u.id === "u-tara");
  check(after.emailUnverified === true, "an admin-made link doesn't count as proving the email", after);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(server?.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await stop(server);
  smtp.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
console.log(`\n${passed} passed`);

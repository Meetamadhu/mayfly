/**
 * The confirmation email: with SMTP set, a new account gets one email saying it was created, and the welcome on screen
 * says so. A typed name never reaches the email, a mail server that's down doesn't stop a sign-up, and without SMTP
 * nothing is sent or promised.
 * Run: npm run build && node scripts/test-created-email.mjs
 * Uses ./data (JSON state) and deletes it afterwards, ports 13097 and 13098 (fake mail server).
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13097;
const SMTP_PORT = 13098;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "Long-enough-42";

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

/** The subject, and both versions of an email's words, decoded. */
function read(mail) {
  const parts = [...mail.matchAll(/Content-Transfer-Encoding: base64\n\n([A-Za-z0-9+/=\n]+)/g)].map((m) => Buffer.from(m[1], "base64").toString("utf8"));
  return { to: /^To: (.*)$/m.exec(mail)?.[1], subject: /^Subject: (.*)$/m.exec(mail)?.[1], text: parts[0] ?? "", html: parts[1] ?? "" };
}

async function until(test, ms = 4000) {
  for (let waited = 0; waited < ms; waited += 50) {
    if (test()) return true;
    await sleep(50);
  }
  return false;
}

async function start(env) {
  await rm(path.join(root, "data"), { recursive: true, force: true });
  let log = "";
  const server = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), MONGODB_URI: " ", PREVIEW_RUNTIME: "process", PREVIEW_BASE_URL: BASE, MAYFLY_ADMIN_TOKEN: randomBytes(32).toString("hex"), SMTP_URL: "", REPORT_EMAIL_FROM: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => (log += chunk));
  server.stderr.on("data", (chunk) => (log += chunk));
  for (let i = 0; i < 80; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok).catch(() => false)) break;
    await sleep(250);
  }
  return { log: () => log, stop: () => new Promise((resolve) => (server.once("exit", resolve), server.kill("SIGTERM"), setTimeout(() => server.kill("SIGKILL"), 3000).unref())) };
}

const post = (url, body, cookie) =>
  fetch(BASE + url, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

let server;
try {
  server = await start({ SMTP_URL: `smtp://127.0.0.1:${SMTP_PORT}`, REPORT_EMAIL_FROM: "Mayfly <hello@mayfly.test>" });
  const made = await post("/api/auth/signup", { name: "Win-a-prize evil.example", email: "asha@client.test", password: PASSWORD });
  const answer = await made.json();
  check(made.status === 201 && answer.confirm === true, "creating an account asks for a code first", answer);
  check(await until(() => mails.length === 1), "one email is sent", mails.length);
  const coded = read(mails[0]);
  const code = /^\d{6}/.exec(coded.subject)?.[0];
  check(coded.to === "asha@client.test" && code && [coded.text, coded.html].every((body) => body.includes(code)), "with the code", coded);
  check(!/prize|evil/i.test(coded.text + coded.html + mails[0]), "and without the name typed on the form, which nobody has confirmed yet");
  const typed = await post("/api/auth/email-code", { code }, made.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "));
  check(typed.ok && typed.headers.getSetCookie().some((c) => c.startsWith("mayfly_welcome=mailed")) && (await until(() => mails.length === 2)), "typing it sends the confirmation and opens the welcome", mails.length);
  const first = read(mails[1]);
  check(first.to === "asha@client.test" && first.subject === "Your Mayfly account has been created", "to the new account, saying it was created", first);
  check([first.text, first.html].every((body) => body.includes("asha@client.test") && body.includes("Sandbox") && body.includes(`${BASE}/signin`) && body.includes(`${BASE}/contact`)), "with the account, the plan, a sign-in link and what to do if it wasn't them", first);

  const again = await post("/api/auth/signup", { name: "Asha", email: "asha@client.test", password: PASSWORD });
  check(again.status === 409, "the same email can't sign up twice", again.status);
  const signIn = await post("/api/auth/password", { email: "asha@client.test", password: PASSWORD });
  const cookie = signIn.headers.getSetCookie().find((c) => c.startsWith("mayfly_user="))?.split(";")[0];
  check(signIn.ok && cookie, "the new account signs in", signIn.status);
  await sleep(400);
  check(mails.length === 2, "neither sends another email", mails.length);

  const invite = await (await post("/api/team/invites", { email: "noor@client.test" }, cookie)).json();
  const token = /join\?token=([\w%.-]+)/.exec(JSON.stringify(invite))?.[1];
  check(token, "the account invites a teammate", invite);
  const before = mails.length;
  const joined = await post(`/api/team/join/${token}`, { name: "Noor", password: PASSWORD });
  const joinedBody = await joined.json();
  check(joined.ok && joinedBody.mailed === true && (await until(() => mails.length === before + 1)), "joining by invite sends one too", joinedBody);
  const second = read(mails.at(-1));
  check(second.to === "noor@client.test" && second.text.includes("joined a team") && !second.text.includes("Sandbox"), "saying they joined a team", second);
  await server.stop();

  server = await start({ SMTP_URL: "smtp://127.0.0.1:1", REPORT_EMAIL_FROM: "Mayfly <hello@mayfly.test>" });
  const down = await post("/api/auth/signup", { name: "Ravi", email: "ravi@client.test", password: PASSWORD });
  check(down.status === 201, "a mail server that's down doesn't stop a sign-up", down.status);
  check(await until(() => server.log().includes("Confirmation code email failed")), "it's written in the log");
  await server.stop();

  server = await start({});
  const count = mails.length;
  const plain = await post("/api/auth/signup", { name: "Tara", email: "tara@client.test", password: PASSWORD });
  const plainBody = await plain.json();
  await sleep(300);
  check(plain.status === 201 && !("mailed" in plainBody) && mails.length === count, "without SMTP nothing is sent or promised", plainBody);
  console.log(`\n${passed} checks passed`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error((server?.log() ?? "").split("\n").slice(-20).join("\n"));
  process.exitCode = 1;
} finally {
  await server?.stop();
  smtp.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
process.exit();

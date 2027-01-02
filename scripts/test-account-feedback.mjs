/**
 * Product feedback from signed-in users (POST /api/account/feedback), saved in the Contact us inbox: signed-out
 * visitors are refused; the rating must be a whole number from 1 to 5 and the comment at most 1000 characters; the
 * name and email come from the account, never from the body; changes need this site's Origin; the same rate limit
 * as Contact us; admins see it as kind "feedback" with the rating, and a message saved before feedback existed
 * still shows as "contact". Each piece of feedback is emailed to FEEDBACK_EMAIL_TO (caught by a small SMTP server
 * here) with Reply-To set to the user; without FEEDBACK_EMAIL_TO nothing is sent, and a mail server that is slow or
 * down never holds up or fails the request. Contact us messages are emailed the same way, to CONTACT_EMAIL_TO.
 * Run: npm run build && node scripts/test-account-feedback.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13044. MONGODB_URI is ignored.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13044;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");
const INBOX = "feedback@mayflypreviews.cv";

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

/** A tiny SMTP server that keeps every message; `silent` never answers, like a mail server that hangs. */
function smtpCatcher({ silent = false } = {}) {
  const messages = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    if (silent) return;
    socket.write("220 catcher ready\r\n");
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
            messages.push(data.join("\r\n"));
            data = null;
            socket.write("250 queued\r\n");
          } else data.push(line.startsWith("..") ? line.slice(1) : line);
        } else if (/^EHLO /.test(line)) socket.write("250 catcher\r\n");
        else if (line === "DATA") {
          data = [];
          socket.write("354 go ahead\r\n");
        } else if (line === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: server.address().port,
        messages,
        close: () => {
          for (const socket of sockets) socket.destroy();
          server.close();
        },
      }),
    ),
  );
}

/** Headers and the decoded plain-text body of a caught message. */
function parseMail(raw) {
  const [head, ...rest] = raw.split("\r\n\r\n");
  const header = (name) => new RegExp(`^${name}: (.*)$`, "mi").exec(head)?.[1];
  return { header, text: Buffer.from(rest.join("").replace(/\r\n/g, ""), "base64").toString("utf8") };
}

// A message saved before feedback existed: no "kind".
const OLD_ID = randomUUID();
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({ environments: [], messages: [{ id: OLD_ID, name: "Old Visitor", email: "old@example.com", message: "Sent before feedback existed.", createdAt: "2026-12-01T10:00:00.000Z", read: true }] }),
);

let mayfly = null;
let log = "";
async function startMayfly(env) {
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
      PREVIEW_REPOS: "",
      MAYFLY_ADMIN_TOKEN: ADMIN,
      MAYFLY_SESSION_SECRET: SESSION_SECRET,
      GITHUB_TOKEN: "",
      GITHUB_WEBHOOK_SECRET: "",
      SMTP_URL: "",
      REPORT_EMAIL_FROM: "",
      FEEDBACK_EMAIL_TO: "",
      CONTACT_EMAIL_TO: "",
      ...env,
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
async function stopMayfly() {
  if (mayfly && mayfly.exitCode == null) {
    const exited = new Promise((resolve) => mayfly.once("exit", resolve));
    mayfly.kill("SIGTERM");
    await exited;
  }
  mayfly = null;
}
async function waitFor(condition, ms = 3000) {
  for (let waited = 0; waited < ms && !condition(); waited += 50) await sleep(50);
  return condition();
}

function cookies(res) {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
}
async function api(method, url, body, headers = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { origin: BASE, ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})), res };
}
const admin = { authorization: `Bearer ${ADMIN}` };

const catcher = await smtpCatcher();
const hanging = await smtpCatcher({ silent: true });
const mailEnv = (port, to = INBOX) => ({ SMTP_URL: `smtp://127.0.0.1:${port}`, REPORT_EMAIL_FROM: "Mayfly <mayfly@example.com>", FEEDBACK_EMAIL_TO: to });

try {
  await startMayfly(mailEnv(catcher.port));

  const signedOut = await api("POST", "/api/account/feedback", { rating: 5, comment: "Love it" });
  check(signedOut.status === 401 && signedOut.json.code === "signed_out", "signed out, feedback is refused with 401", signedOut.json);

  // An account, signed in with a password.
  const made = await api("POST", "/api/auth/signup", { name: "Asha Rao", email: "asha@example.com", password: "correct horse" });
  check(made.status === 201, "an account is created", made.json);
  // Signing up sends a code, and typing it sends the welcome: let both arrive, then count only what comes after them.
  check(await waitFor(() => catcher.messages.length === 1), "with a code by email", catcher.messages.length);
  const code = /^Subject: (\d{6}) /m.exec(JSON.stringify(catcher.messages[0]).replace(/\\r\\n|\\n/g, "\n"))?.[1];
  const signIn = await api("POST", "/api/auth/email-code", { code }, { cookie: cookies(made.res).join("; ") });
  check(await waitFor(() => catcher.messages.length === 2), "and a welcome once it is typed", catcher.messages.length);
  catcher.messages.length = 0;
  const user = cookies(signIn.res).find((c) => c.startsWith("mayfly_user="));
  check(signIn.status === 200 && user, "and signs in");
  const asUser = { cookie: user };

  for (const rating of [0, 6, 2.5, "4", null]) {
    const bad = await api("POST", "/api/account/feedback", { rating }, asUser);
    check(bad.status === 400 && bad.json.field === "rating", `rating ${JSON.stringify(rating)} is refused with 400`, bad.json);
  }
  const missing = await api("POST", "/api/account/feedback", { comment: "no rating" }, asUser);
  check(missing.status === 400 && missing.json.field === "rating", "a missing rating is refused with 400", missing.json);
  const long = await api("POST", "/api/account/feedback", { rating: 3, comment: "x".repeat(1001) }, asUser);
  check(long.status === 400 && long.json.field === "comment", "a comment over 1000 characters is refused with 400", long.json);
  const crossSite = await api("POST", "/api/account/feedback", { rating: 3 }, { ...asUser, origin: "https://evil.example" });
  check(crossSite.status === 403, "feedback sent from another site's page is refused", crossSite.json);
  check(catcher.messages.length === 0, "refused feedback isn't emailed");

  const sent = await api(
    "POST",
    "/api/account/feedback",
    { rating: 4, comment: "Previews are quick.", page: "/board", name: "Someone Else", email: "spoof@example.com", userId: "not-me", kind: "contact" },
    asUser,
  );
  check(sent.status === 200 && sent.json.ok === true, "signed in, feedback with a rating and comment is accepted", sent.json);

  const list = await api("GET", "/api/admin/messages", undefined, admin);
  check(list.status === 200 && list.json.messages.length === 2, "the admin inbox has the feedback and the older message", list.json);
  const fb = list.json.messages[0];
  check(fb.kind === "feedback" && fb.rating === 4 && fb.message === "Previews are quick." && fb.page === "/board", "saved as kind \"feedback\" with the rating, comment and page", fb);
  check(fb.name === "Asha Rao" && fb.email === "asha@example.com", "with the account's name and email, not the ones in the body", fb);
  check(typeof fb.userId === "string" && fb.userId !== "not-me" && fb.read === false, "with the account's user id, unread", fb);
  const old = list.json.messages.find((m) => m.id === OLD_ID);
  check(old?.kind === "contact" && old.name === "Old Visitor" && !("rating" in old), "a message saved before feedback existed shows as Contact", old);

  check(await waitFor(() => catcher.messages.length === 1), "the feedback is emailed", catcher.messages.length);
  const mail = parseMail(catcher.messages[0]);
  check(mail.header("To") === INBOX && mail.header("From") === "Mayfly <mayfly@example.com>", "to FEEDBACK_EMAIL_TO, from REPORT_EMAIL_FROM", { to: mail.header("To"), from: mail.header("From") });
  check(mail.header("Subject") === "Mayfly feedback: 4/5 from Asha Rao", "with the subject \"Mayfly feedback: 4/5 from Asha Rao\"", mail.header("Subject"));
  check(mail.header("Reply-To") === "asha@example.com", "with Reply-To set to the account's email", mail.header("Reply-To"));
  check(/text\/plain/.test(mail.header("Content-Type") ?? ""), "as plain text");
  check(
    ["Rating: 4/5 (Good)", "Previews are quick.", "Page: /board", "From: Asha Rao <asha@example.com>", "Time: "].every((part) => mail.text.includes(part)) &&
      !mail.text.includes("spoof@example.com") &&
      !mail.text.includes("Someone Else"),
    "the body has the rating, comment, page, account name and email, and time",
    mail.text,
  );

  const ratingOnly = await api("POST", "/api/account/feedback", { rating: 1 }, asUser);
  check(ratingOnly.status === 200, "a rating without a comment is accepted");
  check(await waitFor(() => catcher.messages.length === 2), "and emailed too: one email per piece of feedback", catcher.messages.length);
  check(parseMail(catcher.messages[1]).text.includes("(no comment)"), "saying there was no comment");

  // The same limit as Contact us: 3 per address in 10 minutes, counted together with Contact us messages.
  const contact = await api("POST", "/api/contact", { name: "Visitor", email: "v@example.com", message: "A question about plans." });
  check(contact.status === 200, "the Contact us form still works (the third message from this address)", contact.json);
  const limited = await api("POST", "/api/account/feedback", { rating: 5 }, asUser);
  check(limited.status === 429 && limited.json.code === "rate_limited", "the fourth message in 10 minutes is rate limited", limited.json);
  const contactLimited = await api("POST", "/api/contact", { name: "Visitor", email: "v@example.com", message: "Another question here." });
  check(contactLimited.status === 429, "and so is Contact us from the same address");
  await sleep(300);
  check(catcher.messages.length === 2, "without CONTACT_EMAIL_TO, Contact us messages aren't emailed, and neither is rate-limited feedback", catcher.messages.length);

  const end = await api("GET", "/api/admin/messages", undefined, admin);
  const kinds = end.json.messages.map((m) => m.kind);
  check(
    end.json.messages.length === 4 && kinds.filter((k) => k === "feedback").length === 2 && kinds.filter((k) => k === "contact").length === 2,
    "the inbox ends with 2 feedback and 2 contact messages",
    kinds,
  );

  const session = (await api("GET", "/api/auth/session", undefined, asUser)).json;
  check(typeof session.account?.id === "string" && !Number.isNaN(Date.parse(session.account?.createdAt)), "the session tells the board the account's id and age", session.account);

  // Without FEEDBACK_EMAIL_TO: saved, not emailed. (A restart also resets the rate limit.)
  await stopMayfly();
  await startMayfly(mailEnv(catcher.port, ""));
  const unset = await api("POST", "/api/account/feedback", { rating: 5, comment: "No inbox set." }, asUser);
  check(unset.status === 200, "without FEEDBACK_EMAIL_TO, feedback is still accepted", unset.json);
  await sleep(500);
  check(catcher.messages.length === 2, "and no email is sent", catcher.messages.length);
  const kept = await api("GET", "/api/admin/messages", undefined, admin);
  check(kept.json.messages[0]?.message === "No inbox set.", "it's still saved in the inbox");

  // A mail server that never answers: the request doesn't wait for it.
  await stopMayfly();
  await startMayfly(mailEnv(hanging.port));
  const started = Date.now();
  const slow = await api("POST", "/api/account/feedback", { rating: 3, comment: "Mail is hanging." }, asUser);
  const took = Date.now() - started;
  check(slow.status === 200 && took < 2000, "a mail server that hangs doesn't hold up the request", { status: slow.status, took });

  // A mail server that is down: the request still succeeds, and the failure is logged.
  await stopMayfly();
  const closed = await smtpCatcher();
  closed.close();
  await startMayfly(mailEnv(closed.port));
  const down = await api("POST", "/api/account/feedback", { rating: 2, comment: "Mail is down." }, asUser);
  check(down.status === 200, "a mail server that is down doesn't fail the request", down.json);
  check(await waitFor(() => /Feedback email wasn't sent/.test(log)), "the failure is logged", log.slice(-500));
  const last = await api("GET", "/api/admin/messages", undefined, admin);
  check(last.json.messages[0]?.message === "Mail is down.", "and the feedback is saved anyway");

  // Contact us messages go to their own address, with Reply-To set to the visitor.
  await stopMayfly();
  await startMayfly({ ...mailEnv(catcher.port), CONTACT_EMAIL_TO: "hello@mayflypreviews.cv" });
  const before = catcher.messages.length;
  const bot = await api("POST", "/api/contact", { name: "Bot", email: "bot@example.com", message: "buy cheap things now", website: "http://spam.example" });
  const invalid = await api("POST", "/api/contact", { name: "Bo", email: "nope", message: "hello there!" });
  check(bot.status === 200 && invalid.status === 400, "a bot's message and a bad email address are handled as before");
  const demo = await api("POST", "/api/contact", { name: "Meera Iyer", email: "meera@example.com", message: "Team pilot\nCan we see a demo?" });
  check(demo.status === 200, "with CONTACT_EMAIL_TO, a visitor's message is accepted", demo.json);
  check(await waitFor(() => catcher.messages.length > before), "and emailed");
  await sleep(300);
  check(catcher.messages.length === before + 1, "once, and the bot's and the refused one aren't", catcher.messages.length - before);
  const contactMail = parseMail(catcher.messages.at(-1));
  check(contactMail.header("To") === "hello@mayflypreviews.cv" && contactMail.header("From") === "Mayfly <mayfly@example.com>", "to CONTACT_EMAIL_TO only, from REPORT_EMAIL_FROM", contactMail.header("To"));
  check(contactMail.header("Subject") === "Mayfly contact: message from Meera Iyer" && contactMail.header("Reply-To") === "meera@example.com", "replying reaches the visitor", contactMail.header("Reply-To"));
  check(contactMail.text.includes("Team pilot\nCan we see a demo?") && contactMail.text.includes("Meera Iyer <meera@example.com>"), "the body has the message and who sent it", contactMail.text);

  // The mail server refuses or is down: the visitor isn't told, and nothing is lost.
  await stopMayfly();
  await startMayfly({ ...mailEnv(closed.port), CONTACT_EMAIL_TO: "hello@mayflypreviews.cv" });
  const lost = await api("POST", "/api/contact", { name: "Meera Iyer", email: "meera@example.com", message: "Sent while mail is down." });
  check(lost.status === 200, "a mail server that is down doesn't fail a Contact us message", lost.json);
  check(await waitFor(() => /Contact email wasn't sent/.test(log)), "the failure is logged", log.slice(-500));
  const inbox = await api("GET", "/api/admin/messages", undefined, admin);
  check(inbox.json.messages[0]?.message === "Sent while mail is down." && inbox.json.messages[0].kind === "contact", "and the message is in the inbox");

  console.log(`\n${passed} checks passed`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly();
  catcher.close();
  hanging.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

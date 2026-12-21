/**
 * Your account: people change their own name and email and delete their own account. A new email is confirmed by a
 * link when email is set up (and changes at once, unproven, when it isn't). Deleting needs the password, a team owner
 * removes members first, and paid orders stay for the records.
 * Run: npm run build && node scripts/test-account-self.mjs
 * Uses ./data (JSON state) and deletes it afterwards, ports 13067 and 13068 (fake mail server).
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13067;
const SMTP_PORT = 13068;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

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

let server = null;
async function start(env) {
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
      MAYFLY_SESSION_SECRET: "s".repeat(48),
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
  server = { child, log: () => log };
}
async function stop() {
  if (server && server.child.exitCode == null) {
    const exited = new Promise((resolve) => server.child.once("exit", resolve));
    server.child.kill("SIGTERM");
    await exited;
  }
}

async function api(method, url, body, cookie, extra = {}) {
  const res = await fetch(BASE + url, {
    method,
    redirect: "manual",
    headers: { origin: BASE, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json, location: res.headers.get("location"), cookies: res.headers.getSetCookie?.() ?? [] };
}
const cookieOf = (r) => r.cookies.find((c) => c.startsWith("mayfly_user="))?.split(";")[0];
async function signUpAndIn(name, email, password) {
  await api("POST", "/api/auth/signup", { name, email, password });
  const signed = await api("POST", "/api/auth/password", { email, password });
  return cookieOf(signed);
}
function sessionCookie(userId) {
  const key = createHash("sha256").update(`mayfly-user-session:${"s".repeat(48)}`).digest();
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `mayfly_user=${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}
const state = async () => JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));
async function mailTo(address, count) {
  for (let i = 0; i < 50 && mails.filter((m) => m.includes(`To: ${address}`)).length < count; i += 1) await sleep(100);
  return mails.filter((m) => m.includes(`To: ${address}`));
}
const bodyOf = (mail) => Buffer.from(mail.split("\n\n").slice(1).join(""), "base64").toString("utf8");

try {
  await rm(path.join(root, "data"), { recursive: true, force: true });
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "state.json"), JSON.stringify({ environments: [], users: [] }));

  // ---------- Without email set up ----------
  await start({});
  let asha = await signUpAndIn("Asha", "asha@client.com", "asha password 1");
  check(Boolean(asha), "Asha signs up and in");
  check((await api("POST", "/api/auth/profile", { name: "Asha Rao" })).status === 401, "a signed-out visitor can't change a profile");
  check((await api("POST", "/api/auth/profile", { name: "X" }, asha, { origin: "https://evil.example" })).status === 403, "another site can't change it");
  check((await api("POST", "/api/auth/profile", { name: "  " }, asha)).status === 400, "a blank name is refused");
  const renamed = await api("POST", "/api/auth/profile", { name: "Asha Rao" }, asha);
  check(renamed.status === 200 && renamed.json.user.name === "Asha Rao", "Asha changes her name", renamed.json);
  check((await api("GET", "/api/auth/session", undefined, asha)).json.user.name === "Asha Rao", "the new name shows in her session");

  const ravi = await signUpAndIn("Ravi", "ravi@other.com", "ravi password 1");
  check((await api("POST", "/api/auth/email/change", { email: "asha@new.com", password: "wrong one" }, asha)).json.code === "wrong", "changing email needs the right password");
  check((await api("POST", "/api/auth/email/change", { email: "ravi@other.com", password: "asha password 1" }, asha)).status === 409, "an email another account uses is refused");
  const direct = await api("POST", "/api/auth/email/change", { email: "asha@new.com", password: "asha password 1" }, asha);
  check(direct.status === 200 && direct.json.pending === false && direct.json.user.email === "asha@new.com", "without email set up, the email changes at once", direct.json);
  check((await state()).users.find((u) => u.email === "asha@new.com")?.emailUnverified === true, "and counts as unproven");
  check((await api("POST", "/api/auth/password", { email: "asha@new.com", password: "asha password 1" })).status === 200, "Asha signs in with her new email");
  await stop();

  // ---------- With email set up ----------
  await start({ SMTP_URL: `smtp://127.0.0.1:${SMTP_PORT}`, REPORT_EMAIL_FROM: "Mayfly <hello@mayfly.test>" });
  asha = cookieOf(await api("POST", "/api/auth/password", { email: "asha@new.com", password: "asha password 1" }));
  const pending = await api("POST", "/api/auth/email/change", { email: "asha@final.com", password: "asha password 1" }, asha);
  check(pending.status === 200 && pending.json.pending === true, "with email set up, a new email waits for its link", pending.json);
  check((await api("GET", "/api/auth/session", undefined, asha)).json.pendingEmail === "asha@final.com", "the session shows the email waiting");
  check((await api("POST", "/api/auth/password", { email: "asha@new.com", password: "asha password 1" })).status === 200, "until then the old email still signs in");
  const toNew = await mailTo("asha@final.com", 1);
  const toOld = await mailTo("asha@new.com", 1);
  check(toNew.length === 1 && toOld.length === 1 && /changed only once|changes only once/.test(bodyOf(toOld[0])), "the new address gets a link and the old one a notice");
  const link = bodyOf(toNew[0]).match(/https?:\/\/\S+confirm\?token=[\w-]+/)?.[0];
  check(Boolean(link), "the email holds a confirm link", bodyOf(toNew[0]));
  const bad = await api("GET", "/api/auth/email/change/confirm?token=nope");
  check(bad.status === 302 && bad.location === "/account?email=expired", "a wrong link changes nothing", bad.location);
  const ok = await api("GET", new URL(link).pathname + new URL(link).search);
  check(ok.status === 302 && ok.location === "/account?email=changed", "opening the link changes the email", ok.location);
  const after = (await state()).users.find((u) => u.name === "Asha Rao");
  check(after.email === "asha@final.com" && !after.emailUnverified && !after.emailChange, "the new email is proven and nothing is left waiting", after);
  check((await api("GET", new URL(link).pathname + new URL(link).search)).location === "/account?email=expired", "the link works once");
  check((await api("POST", "/api/auth/password", { email: "asha@final.com", password: "asha password 1" })).status === 200, "the new email signs in");

  // ---------- Deleting your own account ----------
  asha = cookieOf(await api("POST", "/api/auth/password", { email: "asha@final.com", password: "asha password 1" }));
  const s = await state();
  const ashaId = s.users.find((u) => u.email === "asha@final.com").id;
  s.users.push({ id: "u-tara", name: "Tara", email: "tara@client.com", createdAt: new Date().toISOString(), teamOwnerId: ashaId });
  s.accounts = { ...(s.accounts ?? {}), [ashaId]: { billing: { credited: 500, spent: 0, orders: [{ id: "order_Test0001", amount: 500, status: "paid", mode: "test", purpose: "credit", createdAt: new Date().toISOString(), paidAt: new Date().toISOString() }] } } };
  await stop();
  await writeFile(path.join(root, "data", "state.json"), JSON.stringify(s));
  await start({});
  asha = cookieOf(await api("POST", "/api/auth/password", { email: "asha@final.com", password: "asha password 1" }));
  check((await api("DELETE", "/api/auth/account", { password: "asha password 1" })).status === 401, "a signed-out visitor can't delete anything");
  check((await api("DELETE", "/api/auth/account", { password: "wrong" }, asha)).json.code === "wrong", "deleting needs the right password");
  const team = await api("DELETE", "/api/auth/account", { password: "asha password 1" }, asha);
  check(team.status === 409 && team.json.code === "has_team", "a team owner removes members first", team.json);
  const cut = (await state());
  cut.users = cut.users.filter((u) => u.id !== "u-tara");
  await stop();
  await writeFile(path.join(root, "data", "state.json"), JSON.stringify(cut));
  await start({});
  asha = cookieOf(await api("POST", "/api/auth/password", { email: "asha@final.com", password: "asha password 1" }));
  const gone = await api("DELETE", "/api/auth/account", { password: "asha password 1" }, asha);
  check(gone.status === 200 && gone.cookies.some((c) => /^mayfly_user=;/.test(c)), "Asha deletes her account and is signed out", gone.json);
  const end = await state();
  check(!end.users.some((u) => u.id === ashaId), "her account is gone");
  check(end.accounts?.[ashaId]?.removed?.name === "Asha Rao" && end.accounts[ashaId].billing.orders.length === 1, "her paid order stays for the records", end.accounts?.[ashaId]);
  check(end.accountLog.some((e) => e.kind === "account_deleted" && e.detail === "Asha Rao deleted their own account" && e.actorName === "Asha Rao"), "the deletion is logged with her name");
  check((await api("POST", "/api/auth/password", { email: "asha@final.com", password: "asha password 1" })).status !== 200, "she can't sign in again");
  check((await api("GET", "/api/auth/session", undefined, asha)).json.signedIn === false, "her old sign-in has ended");
  check((await api("GET", "/api/auth/session", undefined, ravi)).json.signedIn === true, "other people are untouched");

  // GitHub accounts have no password: they type their email to confirm, or DELETE when GitHub shared no email.
  const gh = await state();
  gh.users.push({ id: "u-gita", name: "Gita", email: "gita@client.com", githubId: 501, githubLogin: "gita", createdAt: new Date().toISOString() });
  gh.users.push({ id: "u-noor", name: "Noor", githubId: 502, githubLogin: "noor", createdAt: new Date().toISOString() });
  await stop();
  await writeFile(path.join(root, "data", "state.json"), JSON.stringify(gh));
  await start({});
  const gita = sessionCookie("u-gita");
  check((await api("DELETE", "/api/auth/account", { confirm: "someone@else.com" }, gita)).json?.error === "Type your email to confirm.", "a GitHub account must type its own email");
  check((await api("DELETE", "/api/auth/account", { confirm: "DELETE" }, gita)).status === 400, "DELETE isn't enough when the account has an email");
  check((await api("DELETE", "/api/auth/account", { confirm: "Gita@Client.com" }, gita)).status === 200, "typing the email deletes it");
  const noor = sessionCookie("u-noor");
  const noorWrong = await api("DELETE", "/api/auth/account", { confirm: "yes" }, noor);
  check(noorWrong.status === 400 && noorWrong.json.error === "Type DELETE to confirm.", "an account with no email is asked to type DELETE", noorWrong.json);
  check((await api("DELETE", "/api/auth/account", { confirm: " delete " }, noor)).status === 200, "typing DELETE deletes it");
  const ghEnd = await state();
  check(!ghEnd.users.some((u) => u.id === "u-gita" || u.id === "u-noor"), "both GitHub accounts are gone");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(server?.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await stop();
  smtp.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
console.log(`\n${passed} passed`);

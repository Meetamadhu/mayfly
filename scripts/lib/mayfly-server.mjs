/** Shared by the end-to-end tests: starts the built server on its own port with ./data, and a small mail server. */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let passed = 0;
export function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}
export const finish = () => (process.exitCode ? undefined : console.log(`\n${passed} checks passed`));

export async function waitFor(condition, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 50) {
    if (await condition()) return true;
    await sleep(50);
  }
  return false;
}

export function server({ port, env = {} }) {
  const base = `http://127.0.0.1:${port}`;
  const token = randomBytes(32).toString("hex");
  const secret = randomBytes(24).toString("hex");
  let child = null;
  return {
    base,
    admin: { authorization: `Bearer ${token}` },
    clean: () => rm(path.join(root, "data"), { recursive: true, force: true }),
    /** `extra` settings only hold until the next start. */
    async start(extra = {}) {
      let log = "";
      child = spawn(process.execPath, ["dist/server.js"], {
        cwd: root,
        env: {
          ...process.env,
          PORT: String(port),
          MONGODB_URI: " ",
          PREVIEW_RUNTIME: "process",
          PREVIEW_BASE_URL: base,
          DEMO_PREVIEW: "",
          PREVIEW_REPOS: "",
          MAYFLY_ADMIN_TOKEN: token,
          MAYFLY_SESSION_SECRET: secret,
          GITHUB_TOKEN: "",
          GITHUB_WEBHOOK_SECRET: "",
          ALERT_WEBHOOK_URL: "",
          SMTP_URL: "",
          ...env,
          ...extra,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.on("data", (c) => (log += c));
      child.stderr.on("data", (c) => (log += c));
      const ready = await waitFor(() => /Mayfly ready/.test(log) || child.exitCode != null, 20_000);
      if (!ready || child.exitCode != null) throw new Error(`Mayfly didn't start:\n${log}`);
    },
    async stop() {
      if (child && child.exitCode == null) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        child.kill("SIGTERM");
        await exited;
      }
      child = null;
    },
    async api(method, url, body, headers = {}) {
      const res = await fetch(`${base}${url}`, {
        method,
        redirect: "manual",
        headers: { origin: base, ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: await res.json().catch(() => ({})), res };
    },
  };
}

/** The cookies an answer sets, as a browser would send them back. Cleared ones are left out. */
export const cookiesOf = (res) => (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));

/** The newest 6-digit code emailed to this address. */
export async function codeFor(mail, email) {
  let index = -1;
  const found = await waitFor(() => (index = mail.messages.findLastIndex((message, i) => message.to === email && /is your Mayfly code/.test(mail.read(i).header("Subject")))) >= 0);
  if (!found) throw new Error(`No code was emailed to ${email}`);
  return /^\d{6}/.exec(mail.read(index).header("Subject"))[0];
}

/** Makes an account with a password and returns its sign-in cookie. With `mail` (smtpCatcher), types the emailed code. */
export async function signUp(app, name, email, mail) {
  const made = await app.api("POST", "/api/auth/signup", { name, email, password: "correct horse" });
  if (made.status !== 201) throw new Error(`Sign-up failed: ${JSON.stringify(made.json)}`);
  if (made.json.confirm) {
    const done = await app.api("POST", "/api/auth/email-code", { code: await codeFor(mail, email) }, { cookie: cookiesOf(made.res).join("; ") });
    const cookie = cookiesOf(done.res).find((c) => c.startsWith("mayfly_user="));
    if (!cookie) throw new Error(`Confirming the email failed: ${JSON.stringify(done.json)}`);
    return cookie;
  }
  const signedIn = await app.api("POST", "/api/auth/password", { email, password: "correct horse" });
  const cookie = (signedIn.res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.startsWith("mayfly_user="));
  if (!cookie) throw new Error(`Sign-in failed: ${JSON.stringify(signedIn.json)}`);
  return cookie;
}

/** Keeps every message. `refuse` (a function of the address) makes it turn one down, as a full mailbox or a used-up limit would. */
export function smtpCatcher() {
  const messages = [];
  const catcher = { messages, refuse: () => false };
  const sockets = new Set();
  const listening = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    socket.write("220 catcher ready\r\n");
    let buffer = "";
    let data = null;
    let to = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data) {
          if (line === ".") {
            messages.push({ to, raw: data.join("\r\n") });
            data = null;
            socket.write("250 queued\r\n");
          } else data.push(line.startsWith("..") ? line.slice(1) : line);
        } else if (/^RCPT TO:/.test(line)) {
          to = line.slice(9, -1);
          socket.write(catcher.refuse(to) ? "550 Daily sending limit exceeded\r\n" : "250 ok\r\n");
        } else if (line === "DATA") {
          data = [];
          socket.write("354 go ahead\r\n");
        } else if (line === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  /** One caught message: who it went to, its headers and its plain text. */
  catcher.read = (index) => {
    const { to, raw } = messages[index];
    const [head, ...rest] = raw.split("\r\n\r\n");
    const header = (name) => new RegExp(`^${name}: (.*)$`, "mi").exec(head)?.[1];
    // With an HTML version too, the plain text is the first part's body.
    const text = /multipart/.test(header("Content-Type") ?? "") ? rest[1].split("\r\n--")[0] : rest.join("");
    return { to, header, text: Buffer.from(text.replace(/\r\n/g, ""), "base64").toString("utf8") };
  };
  catcher.close = () => {
    for (const socket of sockets) socket.destroy();
    listening.close();
  };
  return new Promise((resolve) => listening.listen(0, "127.0.0.1", () => resolve(Object.assign(catcher, { port: listening.address().port }))));
}

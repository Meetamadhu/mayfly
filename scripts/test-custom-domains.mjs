/**
 * Clients' own preview domains (PREVIEW_CUSTOM_DOMAINS=1) end to end: only the owner and team admins can set a
 * domain; it's verified by a DNS TXT record holding that account's own code, so another account can't verify or take
 * it; certificates are only allowed for pr-<n>.<verified domain> with a real preview; access stays team, admin and
 * share link, handed to the domain with a one-time ticket; a visitor without access, a forged header, a reused
 * ticket or a tampered pass never reaches the app; Mayfly's own pages and APIs never answer there; the review frame
 * stays on Mayfly; removing the domain or turning the setting off puts everything back.
 * Run: npm run build && node scripts/test-custom-domains.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13053/18782/15353 (UDP, a stand-in DNS server).
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13053;
const MOCK_PORT = 18782;
const DNS_PORT = 15353;
const BASE = `http://127.0.0.1:${PORT}`;
const GH_TOKEN = randomBytes(12).toString("hex");
const ADMIN = randomBytes(32).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");
const DOMAIN = "preview.acme.test";
const HOST = `pr-42.${DOMAIN}`;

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

// ---- a stand-in DNS server: TXT records the test sets, and A records for the preview names ----
const txt = new Map();
const dns = dgram.createSocket("udp4");
dns.on("message", (msg, rinfo) => {
  let offset = 12;
  const labels = [];
  while (msg[offset] !== 0) {
    labels.push(msg.subarray(offset + 1, offset + 1 + msg[offset]).toString());
    offset += msg[offset] + 1;
  }
  offset += 1;
  const name = labels.join(".").toLowerCase();
  const qtype = msg.readUInt16BE(offset);
  const question = msg.subarray(12, offset + 4);
  const answers = [];
  if (qtype === 16 && txt.has(name)) {
    for (const value of txt.get(name)) {
      const data = Buffer.concat([Buffer.from([value.length]), Buffer.from(value)]);
      answers.push({ type: 16, data });
    }
  }
  if (qtype === 1 && name.endsWith(DOMAIN)) answers.push({ type: 1, data: Buffer.from([127, 0, 0, 1]) });
  const header = Buffer.alloc(12);
  msg.copy(header, 0, 0, 2);
  header.writeUInt16BE(answers.length || qtype !== 16 ? 0x8180 : 0x8183, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(answers.length, 6);
  const records = answers.map(({ type, data }) => {
    const head = Buffer.alloc(12);
    head.writeUInt16BE(0xc00c, 0);
    head.writeUInt16BE(type, 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt32BE(0, 6);
    head.writeUInt16BE(data.length, 10);
    return Buffer.concat([head, data]);
  });
  dns.send(Buffer.concat([header, question, ...records]), rinfo.port, rinfo.address);
});
await new Promise((resolve) => dns.bind(DNS_PORT, "127.0.0.1", resolve));

// ---- mock GitHub: one open pull request for the branch ----
const mock = createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    const url = new URL(req.url || "/", "http://x");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (!(req.headers.authorization || "").includes(GH_TOKEN)) return send(401, { message: "Bad credentials" });
    if (req.method === "GET" && url.pathname === "/user") return send(200, { login: "mayfly-bot" });
    if (req.method === "GET" && url.pathname === "/repos/acme/web/pulls") return send(200, [{ number: 42, head: { sha: "b".repeat(40), ref: "feat/shop" } }]);
    if (req.method === "GET" && /\/issues\/\d+\/comments$/.test(url.pathname)) return send(200, []);
    if (req.method === "POST" && /\/issues\/\d+\/comments$/.test(url.pathname)) return send(201, { id: 101 });
    if (req.method === "PATCH") return send(200, {});
    if (req.method === "POST" && url.pathname.includes("/statuses/")) return send(201, {});
    send(404, { message: `mock miss ${req.method} ${url.pathname}` });
  });
});
await new Promise((resolve) => mock.listen(MOCK_PORT, "127.0.0.1", resolve));

let log = "";
let mayfly = null;
async function startMayfly(extra) {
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
      PREVIEW_PASSWORD: "",
      PREVIEW_OWN_PORTS: "",
      PREVIEW_TTL_HOURS: "8",
      MAYFLY_ADMIN_TOKEN: ADMIN,
      MAYFLY_SESSION_SECRET: SESSION_SECRET,
      MAYFLY_DNS_SERVERS: `127.0.0.1:${DNS_PORT}`,
      GITHUB_TOKEN: GH_TOKEN,
      GITHUB_API_URL: `http://127.0.0.1:${MOCK_PORT}`,
      GITHUB_WEBHOOK_SECRET: randomBytes(8).toString("hex"),
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (c) => (log += c));
  mayfly.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 100; i += 1) {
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

async function api(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { origin: BASE, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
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
const asha = { cookie: sessionCookie("u-asha") };
const adm = { cookie: sessionCookie("u-adm") };
const mem = { cookie: sessionCookie("u-mem") };
const ravi = { cookie: sessionCookie("u-ravi") };
const URL_ = "/api/repos/acme/web/domain";

/** What Caddy does on a client's domain: the same request, plus the host name the visitor used. */
function onDomain(pathAndSearch, headers = {}, host = HOST, init = {}) {
  return fetch(`${BASE}${pathAndSearch}`, { redirect: "manual", ...init, headers: { "x-mayfly-custom-host": host, ...headers } });
}
async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}\n${log.slice(-2000)}`);
}
/** A /p/ visit that passes Mayfly's checks, sent on to the custom domain: returns the ticket. */
async function ticketFor(headers, pathAndSearch = "/p/acme/web/42/products?x=1") {
  const res = await fetch(`${BASE}${pathAndSearch}`, { redirect: "manual", headers });
  const location = res.headers.get("location") ?? "";
  return { res, location, ticket: new URL(location, BASE).searchParams.get("mayfly_entry") };
}

const now = "2026-12-01T10:00:00.000Z";
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({
    environments: [],
    users: [
      { id: "u-asha", name: "Asha", email: "asha@acme.test", createdAt: now },
      { id: "u-adm", name: "Adm", email: "adm@acme.test", createdAt: now, teamOwnerId: "u-asha", teamRole: "admin" },
      { id: "u-mem", name: "Mem", email: "mem@acme.test", createdAt: now, teamOwnerId: "u-asha" },
      { id: "u-ravi", name: "Ravi", email: "ravi@other.test", createdAt: now },
    ],
    repoOwners: { "acme/web": "u-asha", "ravi/app": "u-ravi" },
  }),
);

try {
  await startMayfly({ PREVIEW_CUSTOM_DOMAINS: "1" });

  // ---------------- who can set a domain ----------------
  check((await api("GET", URL_)).status === 401, "visitors can't see a repository's domain");
  check((await api("PUT", URL_, { domain: DOMAIN }, mem)).status === 403, "a plain team member can't set one");
  check((await api("PUT", URL_, { domain: DOMAIN }, ravi)).status === 404, "another client can't set one on this repository");
  check((await api("PUT", URL_, { domain: DOMAIN }, { ...asha, origin: "https://evil.test" })).status === 403, "another site can't set one for the owner");
  for (const bad of ["127.0.0.1", "localhost", "acme", "x..acme.test", "-bad.acme.test", "pr-12.acme.test", "a".repeat(64) + ".test"]) {
    const res = await api("PUT", URL_, { domain: bad }, asha);
    check(res.status === 400, `"${bad.slice(0, 20)}" is refused`, res.json);
  }
  const empty = await api("GET", URL_, undefined, adm);
  check(empty.status === 200 && empty.json.domain === null && empty.json.enabled === true, "a team admin sees no domain yet", empty.json);

  const added = await api("PUT", URL_, { domain: `https://*.${DOMAIN.toUpperCase()}/` }, asha);
  check(added.status === 200 && added.json.domain.domain === DOMAIN && added.json.domain.verified === false, "the owner adds a domain, cleaned up and not verified yet", added.json);
  const ashaTxt = added.json.domain.txtValue;
  check(added.json.domain.txtName === `_mayfly.${DOMAIN}` && /^mayfly-verify=[a-f0-9]{32}$/.test(ashaTxt), "it shows the TXT record to add", added.json.domain);
  check(added.json.domain.example === `pr-12.${DOMAIN}` && added.json.domain.wildcard === `*.${DOMAIN}`, "and the CNAME and an example address", added.json.domain);

  const notYet = await api("POST", `${URL_}/verify`, undefined, asha);
  check(notYet.status === 200 && notYet.json.domain.verified === false && /No TXT record/.test(notYet.json.domain.problem), "without the TXT record it isn't verified", notYet.json.domain);

  // Ravi claims the same domain for his own repository: allowed while unverified, but his code is different.
  const raviAdd = await api("PUT", "/api/repos/ravi/app/domain", { domain: DOMAIN }, ravi);
  check(raviAdd.status === 200 && raviAdd.json.domain.txtValue !== ashaTxt, "another account's claim gets its own code", raviAdd.json);

  txt.set(`_mayfly.${DOMAIN}`, ["some-other-record", ashaTxt]);
  const raviVerify = await api("POST", "/api/repos/ravi/app/domain/verify", undefined, ravi);
  check(raviVerify.json.domain.verified === false && /different code/.test(raviVerify.json.domain.problem), "Asha's TXT record doesn't verify Ravi's claim", raviVerify.json.domain);
  const verified = await api("POST", `${URL_}/verify`, undefined, adm);
  check(verified.status === 200 && verified.json.domain.verified === true && verified.json.domain.problem === null, "with the TXT record a team admin verifies it", verified.json.domain);
  const raviAgain = await api("PUT", "/api/repos/ravi/app/domain", { domain: `x.${DOMAIN}` }, ravi);
  check(raviAgain.status === 200, "Ravi can still use another name", raviAgain.status);
  const taken = await api("PUT", "/api/repos/ravi/app/domain", { domain: DOMAIN }, ravi);
  check(taken.status === 409, "a verified domain can't be added by another account", taken.json);

  const state1 = JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8"));
  const kinds = (state1.accountLog ?? []).filter((e) => e.accountId === "u-asha").map((e) => `${e.kind}|${e.actorName}`);
  check(kinds.includes("domain_added|Asha") && kinds.includes("domain_verified|Adm"), "adding and verifying are on the account's log", kinds);

  const adminList = await api("GET", "/api/admin/domains", undefined, admin);
  check(adminList.status === 200 && adminList.json.domains.some((d) => d.domain === DOMAIN && d.verified && d.live && d.account === "Asha"), "the admin sees every domain", adminList.json);
  check((await api("GET", "/api/admin/domains", undefined, asha)).status === 401, "clients can't use the admin list");

  // ---------------- certificates ----------------
  const tls = (name) => fetch(`${BASE}/api/domains/tls-check?domain=${encodeURIComponent(name)}`).then((r) => r.status);
  check((await tls(HOST)) === 404, "no certificate before the pull request has a preview");

  const started = await api("POST", "/api/previews", { repository: "acme/web", branch: "feat/shop", title: "Shop" }, admin);
  check(started.status === 200, "a preview starts", started.json);
  const envId = started.json.environment.id;
  await waitFor(async () => (await api("GET", "/api/environments", undefined, admin)).json.environments.find((e) => e.id === envId)?.status === "ready", "the preview to be ready");

  check((await tls(HOST)) === 200, "a certificate is allowed for pr-42 on the verified domain");
  check((await tls(HOST.toUpperCase())) === 200, "names are matched without case");
  for (const name of [`pr-43.${DOMAIN}`, DOMAIN, `www.${DOMAIN}`, `pr-42.x.${DOMAIN}`, "pr-42.evil.test", "127.0.0.1", ""]) {
    check((await tls(name)) === 404, `no certificate for "${name}"`);
  }

  // ---------------- visiting ----------------
  const stranger = await onDomain("/products?x=1", { accept: "text/html" });
  check(stranger.status === 302 && stranger.headers.get("location") === `${BASE}/p/acme/web/42/products?x=1`, "a visitor without a pass is sent to Mayfly's link for the preview", stranger.headers.get("location"));
  const tricky = await onDomain("//evil.test/x", { accept: "text/html" });
  check((tricky.headers.get("location") ?? "").startsWith(`${BASE}/p/acme/web/42/evil.test/x`), "a // path can't send anyone to another site", tricky.headers.get("location"));
  const post = await onDomain("/api/order", { "content-type": "application/json" }, HOST, { method: "POST", body: "{}" });
  check(post.status === 403, "a form or API call without a pass is refused", post.status);
  const privatePage = await fetch(`${BASE}/p/acme/web/42/products?x=1`, { redirect: "manual" });
  check(privatePage.status === 403, "Mayfly's link still says the preview is private to a stranger", privatePage.status);
  check((await ticketFor(mem)).location.startsWith(`https://${HOST}/`), "a team member is sent on to the custom domain");
  const member = await ticketFor(asha);
  check(member.res.status === 302 && member.location.startsWith(`https://${HOST}/products?x=1&mayfly_entry=`), "the owner is sent there with a one-time ticket, same page and query", member.location);
  check(member.res.headers.get("cache-control") === "no-store", "the redirect isn't cached");

  const otherHost = await onDomain(`/products?x=1&mayfly_entry=${encodeURIComponent(member.ticket)}`, {}, `pr-42.x.${DOMAIN}`);
  check(otherHost.status === 404, "a name that isn't verified answers Not found", otherHost.status);
  const entered = await onDomain(`/products?x=1&mayfly_entry=${encodeURIComponent(member.ticket)}`);
  const setCookie = (entered.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_domain=")) ?? "";
  check(entered.status === 302 && entered.headers.get("location") === "/products?x=1", "the ticket is taken and the address loads without it", entered.headers.get("location"));
  check(/HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie) && !/;\s*Domain=/i.test(setCookie), "the domain's pass is HttpOnly and for this host name only", setCookie);
  const pass = setCookie.split(";")[0];
  const reused = await onDomain(`/products?x=1&mayfly_entry=${encodeURIComponent(member.ticket)}`);
  check(!(reused.headers.getSetCookie?.() ?? []).some((c) => c.startsWith("mayfly_domain=")) && reused.headers.get("location").startsWith(`${BASE}/p/`), "a ticket works only once", reused.headers.get("location"));
  const forged = await onDomain(`/?mayfly_entry=e1.9999999999.AAAAAAAAAAAAAAAA.xyz`);
  check(!(forged.headers.getSetCookie?.() ?? []).length, "a made-up ticket gives no pass");

  const page = await waitFor(async () => {
    const res = await onDomain("/", { accept: "text/html", cookie: `${pass}; theme=dark; mayfly_user=${asha.cookie.slice(12)}` });
    const text = await res.text();
    return res.status === 200 && /Back to (board|admin)/.test(text) ? { res, text } : null;
  }, "the preview page on the custom domain");
  check(!/sandbox/.test(page.res.headers.get("content-security-policy") ?? ""), "the app keeps a normal origin on its own domain (no sandbox)");
  check(page.text.includes(`href="${BASE}/board?from=preview"`), "Mayfly's own pages there link back to Mayfly's address", page.text.slice(-600));

  const tampered = await onDomain("/", { accept: "text/html", cookie: `${pass.slice(0, -2)}xx` });
  check(tampered.status === 302 && tampered.headers.get("location").startsWith(`${BASE}/p/`), "a changed pass is refused");
  const wrongHost = await onDomain("/", { accept: "text/html", cookie: pass }, `pr-7.${DOMAIN}`);
  check(wrongHost.status !== 200, "a pass for pr-42 doesn't open another pull request's address", wrongHost.status);

  const mayflyApi = await onDomain("/api/environments", { accept: "application/json", cookie: pass, ...admin });
  check(!(await mayflyApi.text()).includes('"environments"'), "Mayfly's own API never answers on a client's domain");
  const both = await onDomain("/", { accept: "text/html", "x-mayfly-preview-port": "14300" });
  check(both.status === 302 && both.headers.get("location").startsWith(`${BASE}/p/acme/web/42/`), "a port header sent along can't pick another preview");
  const control = await onDomain("/__preview_sleep", { cookie: pass });
  check(control.status === 404, "the gate's sleep control stays private there", control.status);

  // A forged header from outside this machine would be refused too; here, a name that's not pr-<n>:
  const notPr = await onDomain("/", {}, DOMAIN);
  check(notPr.status === 404, "the bare domain answers Not found", notPr.status);

  // The review page's frame stays on Mayfly's address.
  const framed = await fetch(`${BASE}/p/acme/web/42/`, { redirect: "manual", headers: { ...asha, accept: "text/html", "sec-fetch-dest": "iframe" } });
  check(framed.status !== 302, "the review page's frame isn't sent to the custom domain", framed.status);

  // A share link: opened on Mayfly, then sent on to the custom domain.
  const feedback = await api("GET", "/api/feedback/acme/web/42", undefined, admin);
  const key = /key=([0-9a-f]{32})/.exec(feedback.json.link ?? "")?.[1];
  const shared = await fetch(`${BASE}/p/acme/web/42/?mayfly_share=${key}`, { redirect: "manual" });
  const share = ((shared.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_share_")) ?? "").split(";")[0];
  check(shared.status === 302 && share, "a share link still leaves its cookie on Mayfly");
  check((await ticketFor({ cookie: share }, "/p/acme/web/42/")).location.startsWith(`https://${HOST}/?mayfly_entry=`), "and its holder is sent on to the custom domain");
  check((await ticketFor(admin, "/p/acme/web/42/")).location.startsWith(`https://${HOST}/`), "so is the admin");
  await stopMayfly();

  // ---------------- turned off ----------------
  await startMayfly({ PREVIEW_CUSTOM_DOMAINS: "" });
  check((await onDomain("/", { cookie: pass })).status === 404, "with the setting off, client domains answer Not found");
  check((await tls(HOST)) === 404, "and no certificates are allowed");
  const offVisit = await waitFor(async () => {
    const res = await fetch(`${BASE}/p/acme/web/42/`, { redirect: "manual", headers: { ...asha, accept: "text/html" } });
    return res.status === 200 ? res : null;
  }, "the /p/ preview with the setting off");
  check(/sandbox/.test(offVisit.headers.get("content-security-policy") ?? ""), "and /p/ previews are served and sandboxed as before");
  const offView = await api("GET", URL_, undefined, asha);
  check(offView.json.enabled === false && offView.json.domain.verified, "the owner sees it's not turned on, with the domain kept", offView.json);
  await stopMayfly();

  // ---------------- removing ----------------
  await startMayfly({ PREVIEW_CUSTOM_DOMAINS: "1" });
  check((await api("DELETE", URL_, undefined, mem)).status === 403, "a plain member can't remove the domain");
  const removed = await api("DELETE", URL_, undefined, asha);
  check(removed.status === 200 && removed.json.domain === null, "the owner removes it");
  check((await onDomain("/", { cookie: pass })).status === 404, "the domain stops answering at once");
  const back = await waitFor(async () => {
    const res = await fetch(`${BASE}/p/acme/web/42/`, { redirect: "manual", headers: { ...asha, accept: "text/html" } });
    return res.status === 200 ? res : null;
  }, "the /p/ preview after removing");
  check(back.status === 200, "the preview opens at Mayfly's address again");
  check((await api("DELETE", `/api/admin/domains/x.${DOMAIN}`, undefined, admin)).json?.removed === 1, "the admin can remove a client's domain");
  await stopMayfly();

  console.log(`\n${passed} checks passed.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly().catch(() => {});
  mock.close();
  dns.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

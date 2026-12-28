/**
 * Previews on their own address (PREVIEW_OWN_PORTS=1) end to end: /p/ links redirect to the preview's own port, the
 * web server's port header sends the whole address to the preview (Mayfly's own pages and APIs never answer there),
 * the app keeps a normal origin (no sandbox), Mayfly's own pages there link back to Mayfly, the review helper loads
 * from Mayfly, a visitor can't fake the header, and with the setting off nothing changes.
 * Run: npm run build && node scripts/test-own-ports.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and ports 13041/18781. Run it on a dev machine, not where
 * Mayfly is live. MONGODB_URI is ignored, so it never touches the real database.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOCK_PORT = 18781;
const PORT = 13041;
const BASE = `http://127.0.0.1:${PORT}`;
const GH_TOKEN = randomBytes(12).toString("hex");
const ADMIN = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

// ---- mock GitHub: one open pull request for the branch, and somewhere to post comments ----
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
    if (req.method === "GET" && url.pathname === "/repos/acme/web/pulls") {
      return send(200, [{ number: 42, head: { sha: "b".repeat(40), ref: "feat/shop" } }]);
    }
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
      PREVIEW_TTL_HOURS: "8",
      REAPER_INTERVAL_MS: "1000",
      MAYFLY_ADMIN_TOKEN: ADMIN,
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

const admin = { authorization: `Bearer ${ADMIN}`, origin: BASE };
async function api(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...admin, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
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
/** What Caddy does on a preview port: the same request, plus the port the visitor connected to. */
/** This preview's share cookie (previews are private), once the test has opened its share link. */
let share = "";
function onPort(port, pathAndSearch, headers = {}) {
  return fetch(`${BASE}${pathAndSearch}`, { redirect: "manual", headers: { "x-mayfly-preview-port": String(port), ...(share ? { cookie: share } : {}), ...headers } });
}
/** A page from the demo app or the gate's "Waking up" page, whichever answers first. */
async function previewPage(port, headers = {}) {
  return waitFor(async () => {
    const res = await onPort(port, "/", { accept: "text/html", ...headers });
    const text = await res.text();
    return res.status === 200 && /Back to (board|admin)/.test(text) ? { res, text } : null;
  }, "the preview page");
}

await rm(path.join(root, "data"), { recursive: true, force: true });
try {
  // ---------------- PREVIEW_OWN_PORTS=1 ----------------
  await startMayfly({ PREVIEW_OWN_PORTS: "1" });
  const started = await api("POST", "/api/previews", { repository: "acme/web", branch: "feat/shop", title: "Shop" });
  check(started.status === 200, "a preview starts", started.json);
  const envId = started.json.environment.id;
  await waitFor(async () => (await api("GET", "/api/environments")).json.environments.find((e) => e.id === envId)?.status === "ready", "the preview to be ready");

  const env = (await api("GET", "/api/environments")).json.environments.find((e) => e.id === envId);
  check(/\/p\/acme\/web\/42$/.test(env.url), "the saved link is still /p/..., so old links keep working", env.url);

  // Previews are private: a stranger gets Mayfly's sign-in page; the share link lets anyone in.
  const stranger = await fetch(`${BASE}/p/acme/web/42/products?page=2`, { redirect: "manual" });
  check(stranger.status === 403, "a visitor without the share link isn't sent to the preview", stranger.status);
  const feedback = await api("GET", "/api/feedback/acme/web/42");
  const key = /key=([0-9a-f]{32})/.exec(feedback.json.link ?? "")?.[1];
  const opened = await fetch(`${BASE}/p/acme/web/42/products?page=2&mayfly_share=${key}`, { redirect: "manual" });
  share = ((opened.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_share_")) ?? "").split(";")[0];
  check(opened.status === 302 && share, "the share link leaves a cookie for the preview", opened.status);
  const visit = await fetch(`${BASE}/p/acme/web/42/products?page=2`, { redirect: "manual", headers: { cookie: share } });
  const location = visit.headers.get("location") ?? "";
  const match = /^http:\/\/127\.0\.0\.1:(\d{5})\/products\?page=2$/.exec(location);
  check(visit.status === 302 && match, "a /p/ visit goes to the preview's own address, same page and query", { status: visit.status, location });
  const port = Number(match[1]);
  check(port >= 14300 && port <= 14399, "the address uses a port from 14300-14399", port);
  check(visit.headers.get("cache-control") === "no-store", "the redirect isn't cached, so turning the setting off works at once");

  const { res: page, text: html } = await previewPage(port);
  check(!/sandbox/.test(page.headers.get("content-security-policy") ?? ""), "the app keeps a normal origin on its own address (no sandbox)", page.headers.get("content-security-policy"));
  check(html.includes(`href="${BASE}/board?from=preview"`), "Back on Mayfly's own pages there goes to Mayfly's address", html.slice(-700));
  check(html.includes(`href="${BASE}/"`) && !html.includes('href="/"'), "so does the Mayfly link at the top");
  check(!html.includes('url("/fonts/') , "fonts load from Mayfly's address too");

  const asAdmin = await previewPage(port, { authorization: `Bearer ${ADMIN}` });
  check(asAdmin.text.includes(`href="${BASE}/admin?from=preview"`), "an admin's Back goes to Mayfly's Admin page");

  const portStranger = await onPort(port, "/products?x=1", { accept: "text/html", cookie: "" });
  check(portStranger.status === 302 && portStranger.headers.get("location") === `${BASE}/p/acme/web/42/products?x=1`, "on the preview's own address, a stranger is sent to Mayfly to sign in", portStranger.headers.get("location"));

  const mayflyApi = await onPort(port, "/api/environments", { accept: "application/json" });
  const apiText = await mayflyApi.text();
  check(!apiText.includes('"environments"'), "Mayfly's own API never answers on a preview's address", apiText.slice(0, 200));

  const framed = await onPort(port, "/", { accept: "text/html", "sec-fetch-dest": "iframe" });
  const framedHtml = await framed.text();
  check(framedHtml.includes(`<script src="${BASE}/feedback-frame.js" async></script>`), "the review helper loads from Mayfly, not from the app", framedHtml.slice(0, 300));

  const gone = await onPort(14399, "/", { accept: "text/html" });
  const goneHtml = await gone.text();
  check(gone.status === 404 && goneHtml.includes(`href="${BASE}/board?from=preview"`), "a port with no preview says so and links back to Mayfly", goneHtml.slice(-500));

  for (const bad of ["99999", "4300", "abc", "14300, 14301"]) {
    const res = await onPort(bad, "/");
    check(res.status === 404, `a made-up port header (${bad}) gets Not found`, res.status);
  }

  const control = await onPort(port, "/__preview_sleep", { accept: "application/json" });
  check(control.status === 404, "the gate's sleep control stays private on the preview's address", control.status);

  // A preview's own address must never see Mayfly's sign-in.
  const header = await onPort(port, "/", { accept: "text/html", cookie: `mayfly_admin=${ADMIN}; theme=dark; ${share}` });
  check(header.status === 200, "a request carrying Mayfly's sign-in cookie still loads (the proxy drops that cookie before the app)", header.status);

  // Mayfly's viewer page: Mayfly's bar on top, the preview in a frame below.
  const viewer = await fetch(`${BASE}/view/acme/web/42?from=admin`);
  const viewerHtml = await viewer.text();
  check(viewer.status === 200 && viewerHtml.includes("vw-top") && viewerHtml.includes("acme/"), "the viewer page opens", viewer.status);
  check(viewerHtml.includes("Back to admin") && viewerHtml.includes("Full screen") && viewerHtml.includes('href="/p/acme/web/42/"'), "it has Back, and Full screen opens the preview's own link", viewerHtml.slice(0, 400));
  check(!viewerHtml.includes("No live preview"), "a live preview isn't reported as gone");
  check(!viewerHtml.includes("feat/shop") && !viewerHtml.includes("Shop") && !viewerHtml.includes(">Live<"), "a stranger sees neither its title, its branch nor its state there");
  const viewerAdmin = await (await fetch(`${BASE}/view/acme/web/42`, { headers: { cookie: share } })).text();
  check(viewerAdmin.includes(">Live<"), "someone with the share link sees its state");
  const viewerGone = await (await fetch(`${BASE}/view/acme/web/999`)).text();
  check(viewerGone.includes("No live preview") && viewerGone.includes("Back to board"), "a pull request without a preview says so");
  const viewerOnPort = await (await onPort(port, "/view/acme/web/42", { accept: "text/html" })).text();
  check(!viewerOnPort.includes("vw-top"), "the viewer is Mayfly's page, never served on a preview's address");

  const proxied = await fetch(`${BASE}/p/acme/web/42/`, { method: "POST", headers: { "content-type": "text/plain", cookie: share }, body: "x" });
  check(proxied.status !== 302, "a form posted to an old /p/ page is still forwarded, not redirected", proxied.status);
  await stopMayfly();

  // ---------------- previews on a host name of their own (PREVIEW_HOST) ----------------
  await startMayfly({ PREVIEW_OWN_PORTS: "1", PREVIEW_HOST: "previews.example.test" });
  const direct = (pathAndSearch, headers = {}) =>
    fetch(`${BASE}${pathAndSearch}`, { redirect: "manual", headers: { "x-mayfly-preview-port": String(port), ...headers } });
  const handed = await waitFor(async () => {
    const res = await fetch(`${BASE}/p/acme/web/42/products?page=2`, { redirect: "manual", headers: { cookie: share } });
    return res.status === 302 ? res : null;
  }, "Mayfly to come back with PREVIEW_HOST");
  const handedTo = new URL(handed.headers.get("location") ?? "http://x");
  const passValue = handedTo.searchParams.get("mayfly_pass") ?? "";
  check(
    handedTo.hostname === "previews.example.test" && handedTo.port === String(port) && handedTo.pathname === "/products" && handedTo.searchParams.get("page") === "2" && passValue,
    "a /p/ visit Mayfly lets through goes to the preview host name with a pass",
    handedTo.href,
  );
  const noPass = await direct("/products", { accept: "text/html", cookie: share });
  check(noPass.status === 302 && noPass.headers.get("location") === `${BASE}/p/acme/web/42/products`, "without a pass, Mayfly's cookies don't open it there: it goes back to Mayfly", noPass.headers.get("location"));
  const forgedPass = await direct(`/products?page=2&mayfly_pass=${passValue.replace(/.$/, (c) => (c === "A" ? "B" : "A"))}`);
  check(forgedPass.status === 302 && !(forgedPass.headers.getSetCookie?.() ?? []).some((c) => c.startsWith("mayfly_pass_")), "a changed pass gives no cookie");
  const usePass = await direct(`/products?page=2&mayfly_pass=${encodeURIComponent(passValue)}`);
  const passCookie = ((usePass.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("mayfly_pass_")) ?? "");
  check(usePass.status === 302 && usePass.headers.get("location") === "/products?page=2" && passCookie, "a valid pass becomes a cookie for that preview, and the address loses it", usePass.headers.get("location"));
  check(/HttpOnly/.test(passCookie) && /Max-Age=14400/.test(passCookie), "the pass cookie is HttpOnly and lasts four hours", passCookie);
  const withPass = await waitFor(async () => {
    const res = await direct("/", { accept: "text/html", cookie: passCookie.split(";")[0] });
    return res.status === 200 ? res : null;
  }, "the preview with a pass cookie");
  check(withPass.status === 200, "with the pass cookie the preview opens on its own host name");
  await stopMayfly();

  // ---------------- the team password ----------------
  await startMayfly({ PREVIEW_OWN_PORTS: "1", PREVIEW_PASSWORD: "open sesame please" });
  const locked = await waitFor(async () => {
    const res = await onPort(port, "/products?x=1", { accept: "text/html" });
    return res.status === 302 ? res : null;
  }, "the preview to come back after the restart");
  check(locked.headers.get("location") === `${BASE}/p/acme/web/42/products?x=1`, "without the password, the preview's address sends you to Mayfly to enter it", locked.headers.get("location"));
  const lockedPost = await onPort(port, "/api/order", { "content-type": "application/json" });
  check(lockedPost.status === 302 || lockedPost.status === 401, "and nothing reaches the app", lockedPost.status);
  const passwordPage = await fetch(`${BASE}/p/acme/web/42/products?x=1`, { redirect: "manual", headers: { accept: "text/html" } });
  check(passwordPage.status === 401, "Mayfly's address asks for the password first", passwordPage.status);
  await stopMayfly();

  // ---------------- PREVIEW_OWN_PORTS off ----------------
  await startMayfly({ PREVIEW_OWN_PORTS: "" });
  const off = await onPort(port, "/", { accept: "text/html" });
  check(off.status === 404, "with the setting off, the preview ports answer Not found", off.status);
  const asBefore = await waitFor(async () => {
    const res = await fetch(`${BASE}/p/acme/web/42/`, { redirect: "manual", headers: { accept: "text/html", cookie: share } });
    return res.status === 200 ? res : null;
  }, "the /p/ preview");
  check(/sandbox/.test(asBefore.headers.get("content-security-policy") ?? ""), "and /p/ previews are served and sandboxed as before");
  await stopMayfly();

  console.log(`\n${passed} checks passed.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly().catch(() => {});
  mock.close();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}

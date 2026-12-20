import { request as forward, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import type { Request, Response } from "express";
import { ADMIN_COOKIE, checkAdmin } from "./admin";
import { hasPreviewAccess, passwordPage, PREVIEW_ACCESS_COOKIE, safeNext } from "./preview-access";
import { findProxyTarget, findProxyTargetByGatePort, recordActivity } from "./lifecycle";
import {
  fromThisMachine,
  gatePortForPublic,
  HOME_HEADER,
  isSafeHome,
  mayflyHome,
  ownPortUrl,
  PORT_HEADER,
  previewsHaveOwnPorts,
  previewsOnOwnHost,
} from "./preview-ports";
import { PAUSED_MESSAGE, previewsPaused } from "./budget";
import { limitMessage, repoOverLimit } from "./spend-limit";
import { repoAsleepOnSchedule, sleepMessage } from "./sleep-schedule";
import { hasPreviewPass, isShareCookieName, mayOpenPreview, PASS_PARAM, previewPassCookie, previewPassLink, previewPassLinkValid, SHARE_PARAM, shareCookie } from "./preview-share";
import { feedbackKeyMatches } from "./feedback";
import {
  CUSTOM_HOST_HEADER,
  customDomainsOn,
  DOMAIN_COOKIE,
  domainCookie,
  domainForRepository,
  domainPassesFrom,
  domainPassMatches,
  ENTRY_PARAM,
  issueDomainPass,
  issueEntryTicket,
  liveDomain,
  parsePreviewHost,
  previewHost,
  takeEntryTicket,
  withoutEntry,
} from "./custom-domains";
import { loadState } from "./store";
import { getConfig } from "./config";
import { demoRepositoryFor } from "./public-view";

// Never forwarded in either direction. host is rewritten, x-mayfly-admin is a Mayfly secret.
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const REQUEST_ONLY_DROP = new Set(["host", "x-mayfly-admin"]);

/** Isolates preview document JS from Mayfly's origin (no allow-same-origin). */
const PREVIEW_SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";

const MAYFLY_PAGE_HEADER = "x-mayfly-page";

/** Mayfly's own sign-in cookies. Preview apps run pull-request code, so they must never see or set these. */
// "mayfly_user" is a client's sign-in and "mayfly_view_as" the admin's view of a client: neither may reach a preview.
// "mayfly_domain" is a custom domain's pass for one preview (see custom-domains.ts).
const MAYFLY_COOKIES = new Set([ADMIN_COOKIE, "mayfly_user", "mayfly_view_as", "mayfly_device", PREVIEW_ACCESS_COOKIE, DOMAIN_COOKIE]);

/** True when a Set-Cookie line would set or clear one of Mayfly's sign-in cookies. */
function isAdminSetCookie(value: string) {
  const eq = value.indexOf("=");
  const name = (eq === -1 ? value : value.slice(0, eq)).trim();
  return MAYFLY_COOKIES.has(name) || isShareCookieName(name);
}

/**
 * The Cookie header to forward to a preview: the browser's cookies minus Mayfly's sign-in cookies, or undefined
 * when nothing is left. Without this, a preview's server code would receive the admin's or a team member's session
 * and could replay it against Mayfly's API.
 */
export function forwardableCookie(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  const joined = Array.isArray(value) ? value.join("; ") : value;
  const kept = joined
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const eq = part.indexOf("=");
      const name = (eq === -1 ? part : part.slice(0, eq)).trim();
      return !MAYFLY_COOKIES.has(name) && !isShareCookieName(name);
    });
  return kept.length ? kept.join("; ") : undefined;
}

/**
 * The review page (/review/...) shows a preview in a frame and needs a small helper inside it to draw the comment
 * pins and let a reviewer mark a spot. Mayfly adds that helper to HTML pages it serves into a frame, and nowhere
 * else, so a preview opened normally is byte-for-byte what the app sent.
 */
export const FEEDBACK_SCRIPT_TAG = '<script src="/feedback-frame.js" async></script>';
const MAX_INJECT_BYTES = 5 * 1024 * 1024;

/**
 * The page with the feedback helper added: before </head>, else before </body>, else at the end. Works on the raw
 * bytes (searched as latin1, which maps byte for byte), so a page in any ASCII-compatible charset stays intact.
 */
export function injectFeedbackScript(page: Buffer, home = ""): Buffer {
  const text = page.toString("latin1");
  // On a preview's own address, "/feedback-frame.js" would be the app's file: load the helper from Mayfly.
  const scriptTag = isSafeHome(home) ? FEEDBACK_SCRIPT_TAG.replace('src="/', `src="${home}/`) : FEEDBACK_SCRIPT_TAG;
  if (text.includes(scriptTag)) return page;
  const tag = Buffer.from(scriptTag, "latin1");
  for (const pattern of [/<\/head\s*>/i, /<\/body\s*>/i]) {
    const match = pattern.exec(text);
    if (match) return Buffer.concat([page.subarray(0, match.index), tag, page.subarray(match.index)]);
  }
  return Buffer.concat([page, tag]);
}

/** Adds Sec-Fetch-Dest to Vary, so a browser never reuses a framed page for a normal visit or the other way round. */
function varyOnDest(existing: string | string[] | undefined) {
  const parts = (Array.isArray(existing) ? existing.join(",") : (existing ?? ""))
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.some((part) => part === "*" || part.toLowerCase() === "sec-fetch-dest")) return parts.join(", ");
  return [...parts, "Sec-Fetch-Dest"].join(", ");
}

/**
 * Who is looking, for the "Back" link on Mayfly's own preview pages (the demo app, "Waking up", "No live preview"):
 * a signed-in admin goes back to Admin, anyone else to the board. Sent to the gate as x-mayfly-viewer: admin. It's a
 * yes/no, never the session itself, and the gate doesn't pass it on to a pull request's own app.
 */
export const VIEWER_HEADER = "x-mayfly-viewer";

export function viewerIsAdmin(req: Request) {
  const header = (name: string) => {
    const value = req.headers[name.toLowerCase()];
    return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
  };
  return checkAdmin({ method: "GET", header }) === null;
}

export function backLink(admin: boolean) {
  return admin ? { href: "/admin?from=preview", label: "Back to admin" } : { href: "/board?from=preview", label: "Back to board" };
}

function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  if (Array.isArray(value)) return value[0];
  return value;
}

/**
 * Prepare headers for the browser: drop forged Mayfly-page markers and admin cookie writes,
 * then sandbox real preview app responses (Mayfly's own waking page is exempt).
 * Mutates a plain Node header object in place — one copy for Express and (formerly) Next.
 */
function finalizePreviewHeaders(headers: IncomingHttpHeaders, ownPort: boolean) {
  const mayflyPage = headerValue(headers, MAYFLY_PAGE_HEADER);
  delete headers[MAYFLY_PAGE_HEADER];

  const rawCookies = headers["set-cookie"];
  if (rawCookies) {
    const setCookies = Array.isArray(rawCookies) ? rawCookies : [rawCookies];
    const kept = setCookies.filter((cookie) => !isAdminSetCookie(cookie));
    if (kept.length === 0) delete headers["set-cookie"];
    else headers["set-cookie"] = kept;
  }

  // Only the gate may set x-mayfly-page (it strips the header from the app). Skip sandbox for those pages.
  // A preview on its own address is already a different origin from Mayfly, so it keeps a normal origin: its own
  // fetch("/api/...") calls and localStorage work, which a sandboxed (opaque) origin would block.
  if (!mayflyPage && !ownPort) {
    const existing = headers["content-security-policy"];
    if (existing === undefined) {
      headers["content-security-policy"] = PREVIEW_SANDBOX_CSP;
    } else if (Array.isArray(existing)) {
      headers["content-security-policy"] = [...existing, PREVIEW_SANDBOX_CSP];
    } else {
      headers["content-security-policy"] = [existing, PREVIEW_SANDBOX_CSP];
    }
  }
}

// A page load fans out into many asset requests. One state write per environment per second is plenty.
const ACTIVITY_THROTTLE_MS = 1000;
const lastRecorded = globalThis as unknown as { __previewActivity?: Map<string, number> };

function sendText(res: Response, status: number, body: string) {
  res
    .status(status)
    .set({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
    .send(body);
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// What a person sees at a preview address that has no live preview. Matches board tokens / demo preview card.
const NOT_FOUND_STYLE = `
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 400; font-display: swap; src: url("/fonts/IBMPlexSans-Regular.woff2") format("woff2"); }
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 500; font-display: swap; src: url("/fonts/IBMPlexSans-Medium.woff2") format("woff2"); }
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 600; font-display: swap; src: url("/fonts/IBMPlexSans-SemiBold.woff2") format("woff2"); }
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 700; font-display: swap; src: url("/fonts/IBMPlexSans-Bold.woff2") format("woff2"); }
      :root {
        color-scheme: light;
        --bg: #f3f5f8; --surface: #ffffff; --ink: #0c1a2e; --muted: #536173; --line: #dbe2ea; --soft: #e9eef4;
        --on-ink: #ffffff; --accent: #3ddbb0; --dead: #5b6676; --navy: #0b1633; --navy-ink: #e8eef8; --navy-muted: #a9b6cc;
        --radius: 10px; --radius-lg: 16px; --btn-height: 44px;
      }
      html[data-theme="dark"] {
        color-scheme: dark;
        --bg: #020618; --surface: #0f172b; --ink: #e8f0ec; --muted: #9fb2ab; --line: #24324a; --soft: #1b2740;
        --on-ink: #020618; --dead: #8796ab; --navy: #070d1d;
      }
      @media (prefers-color-scheme: dark) {
        html:not([data-theme="light"]) {
          color-scheme: dark;
          --bg: #020618; --surface: #0f172b; --ink: #e8f0ec; --muted: #9fb2ab; --line: #24324a; --soft: #1b2740;
          --on-ink: #020618; --dead: #8796ab; --navy: #070d1d;
        }
      }
      * { box-sizing: border-box; }
      body {
        margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: var(--bg); color: var(--ink);
        font-family: "IBM Plex Sans", "Segoe UI", sans-serif; font-size: 16px; line-height: 1.45;
      }
      a { color: inherit; }
      /* Mayfly's site header and footer, so this page looks like the rest of the site. */
      .site-head, .site-foot { background: var(--navy); color: var(--navy-ink); }
      .site-head-inner, .site-foot-inner {
        width: min(1180px, calc(100% - 2rem)); margin: 0 auto; display: flex; align-items: center; gap: 1rem; flex-wrap: wrap;
      }
      .site-head-inner { min-height: 64px; padding: 0.6rem 0; justify-content: space-between; }
      .mayfly-strip { display: inline-flex; align-items: center; gap: 0.5rem; color: #fff; text-decoration: none; font-weight: 700; font-size: 1.3rem; letter-spacing: -0.02em; }
      .mayfly-mark { width: 2rem; height: 2rem; flex: none; }
      .site-nav { display: flex; flex-wrap: wrap; gap: 0.25rem 1.1rem; }
      .site-nav a { color: var(--navy-muted); text-decoration: none; font-weight: 500; }
      .site-nav a:hover { color: #fff; }
      .site-main { flex: 1; display: grid; justify-items: center; align-content: start; padding: clamp(1.5rem, 8vh, 5rem) 1rem; }
      .site-foot-inner { justify-content: space-between; padding: 1.5rem 0; font-size: 0.92rem; color: var(--navy-muted); }
      .card { width: min(36rem, 100%); overflow: hidden; border: 2px solid var(--dead); border-radius: var(--radius-lg); background: var(--surface); }
      .band { display: flex; align-items: center; gap: 0.7rem; padding: 0.9rem 1.1rem; background: var(--dead); color: #fff; }
      html[data-theme="dark"] .band { background: #24324a; color: var(--navy-ink); }
      .band svg { flex: none; }
      .word { margin: 0; font-size: 0.78rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
      .body { padding: 1.15rem 1.15rem 1.25rem; }
      h1 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
      .chips { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.75rem 0 0; }
      .chip { max-width: 100%; overflow-wrap: anywhere; border-radius: 999px; background: var(--soft); padding: 0.2rem 0.55rem; color: var(--ink); font-size: 0.84rem; }
      p.line { margin: 0.9rem 0 0; color: var(--muted); }
      .back {
        display: inline-flex; align-items: center; justify-content: center; min-height: var(--btn-height);
        margin-top: 1rem; padding: 0.5rem 0.85rem; border: 1px solid var(--ink); border-radius: var(--radius);
        background: var(--ink); color: var(--on-ink); font-weight: 600; text-decoration: none;
      }`;

// Preview pages are CSP-sandboxed without allow-same-origin, so localStorage throws.
// Prefer ?mayfly_theme=, then localStorage, then prefers-color-scheme.
const THEME_SCRIPT = `
      (function () {
        var theme = null;
        try {
          var q = new URLSearchParams(location.search).get("mayfly_theme");
          if (q === "light" || q === "dark") theme = q;
        } catch (e) {}
        if (!theme) {
          try {
            var stored = localStorage.getItem("mayfly-theme");
            if (stored === "light" || stored === "dark") theme = stored;
          } catch (e) {}
        }
        if (!theme) {
          try {
            theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
          } catch (e) {
            theme = "light";
          }
        }
        document.documentElement.dataset.theme = theme;
      })();`;

/** A 404 page for an address with no live preview. Repository and number come from the URL, so they are escaped. */
function noPreview(
  res: Response,
  repository: string,
  pr: string,
  line: string,
  admin = false,
  page: { status: number; title: string; word: string; action?: { href: string; label: string } } = { status: 404, title: "No live preview", word: "No preview" },
  home = "",
) {
  // Shown on a preview's own address, the page's links and fonts point back to Mayfly's address.
  const at = isSafeHome(home) ? home : "";
  const back = page.action ?? backLink(admin);
  const shown = (value: string) => escapeHtml(value.length > 100 ? `${value.slice(0, 100)}…` : value);
  const body = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(page.title)}</title>
    <style>${at ? NOT_FOUND_STYLE.replaceAll('url("/fonts/', `url("${at}/fonts/`) : NOT_FOUND_STYLE}
    </style>
    <script>${THEME_SCRIPT}
    </script>
  </head>
  <body>
    <header class="site-head">
      <div class="site-head-inner">
        <a class="mayfly-strip" href="${at}/" aria-label="Mayfly home">
          <svg class="mayfly-mark" viewBox="84 64 364 364" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M305 103 H207 A100 100 0 0 0 107 203 V310 A100 100 0 0 0 207 410 H313 A100 100 0 0 0 413 310 V205" stroke-width="34"/><path d="M178 218 V296 M178 257 A40 40 0 0 1 258 257 V296 M258 257 A40 40 0 0 1 338 257 V296" stroke-width="40"/></g><g fill="#3ddbb0"><circle cx="347.5" cy="164" r="25"/><circle cx="385" cy="130" r="14.5"/><circle cx="414" cy="104.5" r="11"/><circle cx="437.5" cy="85" r="7.5"/></g></svg>
          mayfly
        </a>
        <nav class="site-nav" aria-label="Mayfly">
          <a href="${at}/board">Previews</a>
          <a href="${at}/pricing">Pricing</a>
          <a href="${at}/docs">Docs</a>
          <a href="${at}/contact">Contact us</a>
        </nav>
      </div>
    </header>
    <main class="site-main">
    <section class="card">
      <header class="band">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M9 9l6 6M15 9l-6 6" />
        </svg>
        <p class="word">${escapeHtml(page.word)}</p>
      </header>
      <div class="body">
        <h1>${escapeHtml(page.title)}</h1>
        <p class="chips">
          <span class="chip">${shown(repository)}</span>
          <span class="chip">PR #${shown(pr)}</span>
        </p>
        <p class="line">${escapeHtml(line)}</p>
        <a class="back" id="back" href="${at}${escapeHtml(back.href)}">${escapeHtml(back.label)}</a>
      </div>
    </section>
    </main>
    <footer class="site-foot">
      <div class="site-foot-inner">
        <span>© ${new Date().getFullYear()} Mayfly</span>
        <nav class="site-nav" aria-label="Footer">
          <a href="${at}/docs">Docs</a>
          <a href="${at}/pricing">Pricing</a>
          <a href="${at}/contact">Contact us</a>
          <a href="${at}/signin">Sign in</a>
        </nav>
      </div>
    </footer>
  </body>
</html>`;
  res
    .status(page.status)
    .set({
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(page.status === 503 ? { "retry-after": "3600" } : {}),
    })
    .send(body);
}

/**
 * The path inside the preview app, taken from the raw request URL so encodings are preserved.
 * Everything up to and including /p/<owner>/<name>/<pr> is stripped.
 */
function upstreamTarget(originalUrl: string) {
  const q = originalUrl.indexOf("?");
  const pathname = q === -1 ? originalUrl : originalUrl.slice(0, q);
  const search = q === -1 ? "" : originalUrl.slice(q);
  const parts = pathname.split("/"); // ["", "p", owner, name, pr, ...rest]
  const rest = parts.slice(5).join("/");
  return { path: `/${rest}`, search };
}

function countActivity(envId: string) {
  const map = (lastRecorded.__previewActivity ??= new Map());
  const now = Date.now();
  const previous = map.get(envId) ?? 0;
  if (now - previous < ACTIVITY_THROTTLE_MS) return Promise.resolve();
  map.set(envId, now);
  return recordActivity(envId).then(
    () => undefined,
    (error) => console.error("Recording preview activity failed", error),
  );
}

function paramString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function copyResponseHeaders(incoming: IncomingMessage, ownPort: boolean): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = {};
  for (const [key, value] of Object.entries(incoming.headers)) {
    if (HOP_BY_HOP.has(key) || value === undefined) continue;
    headers[key] = value;
  }
  finalizePreviewHeaders(headers, ownPort);
  return headers;
}

/** The ?<name>=<value> of a request, and the same address without it; null when there is none. */
function takeParam(originalUrl: string, name: string): { key: string; rest: string } | null {
  const q = originalUrl.indexOf("?");
  if (q === -1) return null;
  const params = new URLSearchParams(originalUrl.slice(q + 1));
  const key = params.get(name);
  if (!key || key.length > 100) return null;
  params.delete(name);
  const rest = params.toString();
  return { key, rest: `${originalUrl.slice(0, q)}${rest ? `?${rest}` : ""}` };
}

/** The ?mayfly_share=<key> of a request, and the same address without it; null when there is none. */
function shareParam(originalUrl: string) {
  return takeParam(originalUrl, SHARE_PARAM);
}

/** The preview's own address for a visit Mayfly has let through: with a pass when it's on a host name of its own. */
function ownAddressFor(target: { envId: string; port: number }, pathAndSearch: string) {
  if (!previewsOnOwnHost()) return ownPortUrl(target.port, pathAndSearch);
  const pass = previewPassLink(target.envId);
  if (!pass) return ownPortUrl(target.port, pathAndSearch);
  const joiner = pathAndSearch.includes("?") ? "&" : "?";
  return ownPortUrl(target.port, `${pathAndSearch}${joiner}${PASS_PARAM}=${encodeURIComponent(pass)}`);
}

/** What someone who may not open a preview sees: a sign-in page, never the app. */
function privatePreview(req: Request, res: Response, repository: string, pr: string, back: string) {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    sendText(res, 403, "This preview is private. Sign in to Mayfly, or open the preview's share link.");
    return;
  }
  noPreview(res, repository, pr, "This preview is private. Sign in with an account on this team, or ask the team for the preview's share link.", false, {
    status: 403,
    title: "This preview is private",
    word: "Private",
    action: { href: `/signin?next=${encodeURIComponent(back)}`, label: "Sign in" },
  });
}

/**
 * Express preview proxy. Streams the client request to the gate/app and the upstream
 * response back — no Web Request/Response conversion.
 */
export async function proxyPreview(req: Request, res: Response): Promise<void> {
  const owner = paramString(req.params.owner);
  const name = paramString(req.params.name);
  const pr = paramString(req.params.pr);
  const notAPreview = "This address is not a pull request preview.";

  if (!/^\d{1,9}$/.test(pr)) {
    noPreview(res, `${owner}/${name}`, pr, notAPreview, viewerIsAdmin(req));
    return;
  }

  let repository: string;
  try {
    repository = `${decodeURIComponent(owner)}/${decodeURIComponent(name)}`;
  } catch {
    noPreview(res, `${owner}/${name}`, pr, notAPreview, viewerIsAdmin(req));
    return;
  }
  // The name in the address, which pages show: /p/owner/mayfly/<pr> is the demo preview under its public name.
  const shownAs = repository;
  repository = demoRepositoryFor(repository, Number(pr), getConfig().demo);

  // Team password (PREVIEW_PASSWORD): checked before anything else, so without it nobody can tell which previews exist.
  if (!hasPreviewAccess({ method: req.method, headers: req.headers })) {
    const method = req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 401, "This preview is private. Open it in a browser and enter the team password.");
      return;
    }
    res.status(401);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    res.end(passwordPage({ repository: shownAs, pr, next: safeNext(req.originalUrl) ?? `/p/${owner}/${name}/${pr}/` }));
    return;
  }

  const target = await findProxyTarget(repository, Number(pr));
  if (!target) {
    noPreview(res, shownAs, pr, "This pull request was closed, expired or removed, so its preview is gone.", viewerIsAdmin(req));
    return;
  }
  // A share link (?mayfly_share=<key>): remember it for this preview, then load the address without it.
  const share = shareParam(req.originalUrl);
  if (share && feedbackKeyMatches(target.envId, share.key)) {
    res.setHeader("Set-Cookie", shareCookie(target.envId, share.key));
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, share.rest);
    return;
  }
  // Only the owner's team, the admin and share-link holders may open it; anyone else never wakes it.
  if (!(await mayOpenPreview(req.headers, target, repository))) {
    privatePreview(req, res, repository, pr, `/p/${owner}/${name}/${pr}/`);
    return;
  }
  // The monthly budget has been reached: a visit must not wake the preview (and run up more cost).
  if (previewsPaused() && !target.demo) {
    noPreview(res, repository, pr, PAUSED_MESSAGE, viewerIsAdmin(req), { status: 503, title: "Previews are paused", word: "Paused" });
    return;
  }
  // The account that owns it reached its monthly spending limit: a visit must not wake it either.
  const overLimit = target.demo ? null : repoOverLimit(repository);
  if (overLimit) {
    noPreview(res, repository, pr, limitMessage(overLimit), viewerIsAdmin(req), { status: 503, title: "Spending limit reached", word: "Paused" });
    return;
  }
  // The account's quiet hours (its sleep schedule): a visit must not wake it until they end.
  const quiet = target.demo ? null : repoAsleepOnSchedule(repository);
  if (quiet) {
    noPreview(res, repository, pr, sleepMessage(quiet), viewerIsAdmin(req), { status: 503, title: "Asleep on schedule", word: "Asleep" });
    return;
  }

  const { path, search } = upstreamTarget(req.originalUrl);
  // The client's own domain (PREVIEW_CUSTOM_DOMAINS=1): a visit that passed the checks above goes there with a
  // one-time entry ticket. The review page's frame stays here, where its feedback helper and sign-in already work.
  if (
    customDomainsOn() &&
    !target.demo &&
    (req.method === "GET" || req.method === "HEAD") &&
    headerValue(req.headers, "sec-fetch-dest") !== "iframe"
  ) {
    const state = await loadState();
    const domain = domainForRepository(state.customDomains, state.repoOwners, repository);
    if (domain) {
      const host = previewHost(domain.domain, Number(pr));
      const ticket = issueEntryTicket(target.envId, host);
      if (ticket) {
        const joiner = search ? "&" : "?";
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.redirect(302, `https://${host}${path}${search}${joiner}${ENTRY_PARAM}=${encodeURIComponent(ticket)}`);
        return;
      }
    }
  }
  // Previews with their own address: a visit to /p/... goes there, so the app is served at the root of its address.
  // Other methods (a form posted from an old page) are still forwarded here.
  if (previewsHaveOwnPorts() && (req.method === "GET" || req.method === "HEAD")) {
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, ownAddressFor(target, `${path}${search}`));
    return;
  }
  await forwardToPreview(req, res, target, path, search, false);
}

/**
 * A request that came in on a preview's own port (PREVIEW_OWN_PORTS=1). The web server in front of Mayfly says which
 * port; everything on that port belongs to the preview, path and all, so Mayfly's own pages are never served there.
 */
export async function proxyPreviewPort(req: Request, res: Response): Promise<void> {
  const home = mayflyHome();
  const gatePort = gatePortForPublic(req.headers[PORT_HEADER]);
  if (!previewsHaveOwnPorts() || !fromThisMachine(req.socket.remoteAddress) || gatePort === null || !isSafeHome(home)) {
    sendText(res, 404, "Not found.");
    return;
  }
  const target = await findProxyTargetByGatePort(gatePort);
  const q = req.originalUrl.indexOf("?");
  const path = q === -1 ? req.originalUrl : req.originalUrl.slice(0, q);
  const search = q === -1 ? "" : req.originalUrl.slice(q);
  const method = req.method.toUpperCase();
  if (!target) {
    noPreview(res, "This address", String(gatePort + 10000), "This preview was closed, expired or removed.", viewerIsAdmin(req), undefined, home);
    return;
  }
  const [owner, name] = target.repository.split("/");
  const link = `/p/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${target.prNumber}`;
  const ownHost = previewsOnOwnHost();
  // On a host name of its own, Mayfly's cookies don't arrive here: Mayfly sends a pass instead (see ownAddressFor).
  const pass = ownHost ? takeParam(req.originalUrl, PASS_PARAM) : null;
  if (pass && (method === "GET" || method === "HEAD")) {
    if (previewPassLinkValid(pass.key, target.envId)) {
      const cookie = previewPassCookie(target.envId);
      if (cookie) res.setHeader("Set-Cookie", cookie);
    }
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, pass.rest || "/");
    return;
  }
  const passed = ownHost && (target.demo || hasPreviewPass(req.headers, target.envId));
  // Share links and sign-in are handled on Mayfly's own address (with no host name of its own, Mayfly's cookies
  // reach every port of this host name).
  if (shareParam(req.originalUrl) || (ownHost ? !passed : !(await mayOpenPreview(req.headers, target, target.repository)))) {
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 403, "This preview is private. Sign in to Mayfly, or open the preview's share link.");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, `${home}${link}${path === "/" ? "/" : path}${search}`);
    return;
  }
  // The team password is asked on Mayfly's own address; its cookie is sent to every port of the same host name. A pass
  // is only given after that check, so it covers it.
  if (!passed && !hasPreviewAccess({ method: req.method, headers: req.headers })) {
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 401, "This preview is private. Open it in a browser and enter the team password.");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, `${home}${link}${path === "/" ? "/" : path}${search}`);
    return;
  }
  if (previewsPaused() && !target.demo) {
    noPreview(res, target.repository, String(target.prNumber), PAUSED_MESSAGE, viewerIsAdmin(req), {
      status: 503,
      title: "Previews are paused",
      word: "Paused",
    }, home);
    return;
  }
  const overLimit = target.demo ? null : repoOverLimit(target.repository);
  if (overLimit) {
    noPreview(res, target.repository, String(target.prNumber), limitMessage(overLimit), viewerIsAdmin(req), {
      status: 503,
      title: "Spending limit reached",
      word: "Paused",
    }, home);
    return;
  }
  const quiet = target.demo ? null : repoAsleepOnSchedule(target.repository);
  if (quiet) {
    noPreview(res, target.repository, String(target.prNumber), sleepMessage(quiet), viewerIsAdmin(req), {
      status: 503,
      title: "Asleep on schedule",
      word: "Asleep",
    }, home);
    return;
  }
  await forwardToPreview(req, res, target, path || "/", search, true, home);
}

/**
 * A request on a client's own domain (PREVIEW_CUSTOM_DOMAINS=1), such as pr-12.preview.client.com. The web server in
 * front of Mayfly marks it with x-mayfly-custom-host. Mayfly's cookies never reach this site, so access is the
 * domain's own pass for this preview, given in exchange for a one-time ticket after the usual checks on Mayfly's /p/
 * link. Without a pass, a visitor is sent to that link.
 */
export async function proxyCustomDomain(req: Request, res: Response): Promise<void> {
  const home = mayflyHome();
  const parsed = parsePreviewHost(req.headers[CUSTOM_HOST_HEADER]);
  if (!customDomainsOn() || !fromThisMachine(req.socket.remoteAddress) || !parsed || !isSafeHome(home)) {
    sendText(res, 404, "Not found.");
    return;
  }
  const state = await loadState();
  const domain = liveDomain(state.customDomains, state.repoOwners, parsed.domain);
  if (!domain) {
    sendText(res, 404, "Not found.");
    return;
  }
  const repository = domain.repository;
  const pr = String(parsed.prNumber);
  const target = await findProxyTarget(repository, parsed.prNumber);
  if (!target || target.demo) {
    noPreview(res, repository, pr, "This pull request was closed, expired or removed, so its preview is gone.", false, undefined, home);
    return;
  }
  const method = req.method.toUpperCase();
  const [owner, name] = repository.split("/");
  const link = `/p/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${pr}`;
  const https = req.protocol === "https" || headerValue(req.headers, "x-forwarded-proto") === "https" || process.env.NODE_ENV === "production";

  // First visit after Mayfly's checks: trade the one-time ticket for this site's own pass, then load the address
  // without it, so the ticket never reaches the app or its logs.
  // "//evil.example" as a path would be read as another site by the browser: keep it a path on this one.
  const requested = `/${req.originalUrl.replace(/^[\/\\]+/, "")}`;
  const entry = withoutEntry(requested);
  if (entry.ticket !== null) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const pass = takeEntryTicket(entry.ticket, target.envId, parsed.host) ? issueDomainPass(target.envId, parsed.host) : null;
    if (pass) res.setHeader("Set-Cookie", domainCookie(pass, https));
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 403, "This preview is private. Open it in a browser.");
      return;
    }
    // A used or expired ticket goes round once more through Mayfly, which checks access again.
    res.redirect(302, pass ? entry.rest : `${home}${link}${entry.rest}`);
    return;
  }

  const passes = domainPassesFrom(req.headers.cookie);
  if (!passes.some((value) => domainPassMatches(value, target.envId, parsed.host))) {
    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 403, "This preview is private. Open it in a browser and sign in to Mayfly, or open the preview's share link.");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, `${home}${link}${requested}`);
    return;
  }
  if (previewsPaused()) {
    noPreview(res, repository, pr, PAUSED_MESSAGE, false, { status: 503, title: "Previews are paused", word: "Paused" }, home);
    return;
  }
  const overLimit = repoOverLimit(repository);
  if (overLimit) {
    noPreview(res, repository, pr, limitMessage(overLimit), false, { status: 503, title: "Spending limit reached", word: "Paused" }, home);
    return;
  }
  const quiet = repoAsleepOnSchedule(repository);
  if (quiet) {
    noPreview(res, repository, pr, sleepMessage(quiet), false, { status: 503, title: "Asleep on schedule", word: "Asleep" }, home);
    return;
  }
  const q = requested.indexOf("?");
  const path = q === -1 ? requested : requested.slice(0, q);
  const search = q === -1 ? "" : requested.slice(q);
  await forwardToPreview(req, res, target, path || "/", search, true, home);
}

async function forwardToPreview(
  req: Request,
  res: Response,
  target: { envId: string; port: number },
  path: string,
  search: string,
  ownPort: boolean,
  home = "",
): Promise<void> {
  const method = req.method.toUpperCase();
  // The gate's sleep control is not part of the public preview. Callers who can reach the
  // proxy must not be able to stop the app; Mayfly talks to 127.0.0.1 itself.
  if (path.startsWith("/__preview_") && !(method === "GET" && path === "/__preview_status")) {
    sendText(res, 404, "Not found.");
    return;
  }

  const isStatus = path === "/__preview_status";
  const isProbe = Boolean(req.headers["x-mayfly-probe"]);

  // Only a real visit counts as activity. Status polls and wake probes never do.
  // This is the one place activity is recorded; the forward below goes to the gate, which does not call back.
  const activity = isStatus || isProbe ? Promise.resolve() : countActivity(target.envId);

  const headers: Record<string, string | string[] | undefined> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(key) || REQUEST_ONLY_DROP.has(key) || value === undefined) continue;
    headers[key] = value;
  }
  // An Authorization header carrying Mayfly's admin token is Mayfly's, not the app's: never forwarded.
  const authorization = headerValue(req.headers, "authorization");
  if (authorization && checkAdmin({ method: "GET", header: (n) => (n === "authorization" ? authorization : null) }) === null) {
    delete headers.authorization;
  }
  const cookie = forwardableCookie(req.headers.cookie);
  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;
  headers.host = `127.0.0.1:${target.port}`;
  const originalHost = req.headers.host;
  if (originalHost) headers["x-forwarded-host"] = originalHost;
  // Same protocol value Express/Mayfly sees for this request (http behind a plain listen).
  headers["x-forwarded-proto"] = req.protocol;
  delete headers[VIEWER_HEADER];
  delete headers[PORT_HEADER];
  delete headers[CUSTOM_HOST_HEADER];
  delete headers[HOME_HEADER];
  if (viewerIsAdmin(req)) headers[VIEWER_HEADER] = "admin";
  // On its own address, the gate's "Waking up" page needs Mayfly's address for its links and fonts.
  if (ownPort && isSafeHome(home)) headers[HOME_HEADER] = home;

  const hasBody = method !== "GET" && method !== "HEAD";

  // A page loading inside the review page's frame gets the feedback helper. Ask the app for it uncompressed and
  // fresh, so it can be added (a cached or compressed copy can't be).
  const framed = method === "GET" && headerValue(req.headers, "sec-fetch-dest") === "iframe" && !isStatus && !isProbe;
  if (framed) {
    headers["accept-encoding"] = "identity";
    delete headers["if-none-match"];
    delete headers["if-modified-since"];
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    let upstream: ReturnType<typeof forward>;
    try {
      upstream = forward(
        { hostname: "127.0.0.1", port: target.port, path: `${path}${search}`, method, headers },
        (incoming) => {
          const fromMayfly = Boolean(headerValue(incoming.headers, MAYFLY_PAGE_HEADER));
          const responseHeaders = copyResponseHeaders(incoming, ownPort);
          const status = incoming.statusCode || 502;
          const noBody = method === "HEAD" || status === 204 || status === 205 || status === 304;
          const html = /^text\/html\b/i.test(headerValue(incoming.headers, "content-type") ?? "");
          if (html && !fromMayfly) responseHeaders.vary = varyOnDest(responseHeaders.vary);
          const encoding = (headerValue(incoming.headers, "content-encoding") ?? "identity").trim().toLowerCase();
          const declared = Number(headerValue(incoming.headers, "content-length") ?? "0");
          const inject =
            framed && !noBody && !fromMayfly && html && status === 200 && encoding === "identity" && declared <= MAX_INJECT_BYTES;

          res.status(status);
          for (const [key, value] of Object.entries(responseHeaders)) {
            if (value === undefined) continue;
            res.setHeader(key, value);
          }

          if (noBody) {
            incoming.resume();
            res.end();
            finish();
            return;
          }

          incoming.on("error", () => {
            if (!res.headersSent) sendText(res, 502, "Preview is not reachable.");
            else res.destroy();
            finish();
          });
          res.on("close", () => {
            incoming.destroy();
            finish();
          });
          res.on("finish", finish);
          if (!inject) {
            incoming.pipe(res);
            return;
          }
          // Hold the page, add the helper, then send it. A page that turns out bigger than 5 MB is sent as it is.
          const chunks: Buffer[] = [];
          let size = 0;
          let passedThrough = false;
          incoming.on("data", (chunk: Buffer) => {
            if (passedThrough) return;
            chunks.push(chunk);
            size += chunk.length;
            if (size > MAX_INJECT_BYTES) {
              passedThrough = true;
              incoming.pause();
              for (const held of chunks) res.write(held);
              chunks.length = 0;
              incoming.removeAllListeners("data");
              incoming.removeAllListeners("end");
              incoming.pipe(res);
              incoming.resume();
            }
          });
          incoming.on("end", () => {
            if (passedThrough) return;
            const page = injectFeedbackScript(Buffer.concat(chunks), ownPort ? home : "");
            res.removeHeader("etag");
            res.setHeader("content-length", String(page.length));
            res.end(page);
          });
        },
      );
    } catch {
      sendText(res, 400, "Invalid preview path.");
      finish();
      return;
    }

    upstream.on("error", () => {
      if (!res.headersSent) sendText(res, 502, "Preview is not reachable.");
      finish();
    });

    const onClientGone = () => {
      upstream.destroy();
      finish();
    };
    req.on("aborted", onClientGone);
    res.on("close", () => {
      if (!res.writableEnded) onClientGone();
    });

    if (hasBody) {
      req.on("error", () => {
        upstream.destroy();
        finish();
      });
      req.pipe(upstream);
    } else {
      upstream.end();
    }
  });

  await activity;
}

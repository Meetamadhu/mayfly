
import { execFile, spawn } from "node:child_process";
import { createServer, request as forward } from "node:http";

// The repository's preview variables (src/lib/preview-settings.ts). They're taken out of this process's own
// environment straight away and handed to Docker by name (-e NAME, the value read from Docker's environment), so
// a value never appears on a command line or reaches anything else this gate starts.
const APP_ENV_PREFIX = "MAYFLY_APP_ENV_";
const appVars = {};
for (const [name, value] of Object.entries(process.env)) {
  if (!name.startsWith(APP_ENV_PREFIX)) continue;
  const appName = name.slice(APP_ENV_PREFIX.length);
  if (/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(appName) && value !== undefined) appVars[appName] = value;
  delete process.env[name];
}

// What the app printed, kept in memory for admins (GET /__preview_logs, reachable only from this machine). Values
// of the repository's preview variables are hidden before a line is kept, and short ones (under 4 characters) stay
// so ordinary words aren't blanked. The log lives as long as this gate, so it survives sleep and wake.
const LOG_LINES = 300;
const LOG_LINE_CHARS = 1000;
const appLog = [];
// How many lines have ever been kept, so Mayfly's live Logs tab can ask only for the new ones.
let appLogSeq = 0;
const appSecrets = Object.values(appVars)
  .flatMap((value) => [value, ...String(value).split(/\r?\n/)])
  .map((value) => value.trim())
  .filter((value) => value.length >= 4)
  .sort((a, b) => b.length - a.length);

function hideSecrets(text) {
  let out = text;
  for (const secret of appSecrets) out = out.split(secret).join("[hidden]");
  return out;
}

function pushLog(line) {
  const clean = hideSecrets(String(line).replace(/\s+$/, ""));
  if (!clean.trim()) return;
  appLog.push(clean.length > LOG_LINE_CHARS ? `${clean.slice(0, LOG_LINE_CHARS)}…` : clean);
  appLogSeq += 1;
  if (appLog.length > LOG_LINES) appLog.splice(0, appLog.length - LOG_LINES);
}

/** A stream's output, cut into lines as it arrives. `label` marks whose line it is when two apps share the log. */
function lineSplitter(label = "") {
  let partial = "";
  const keep = (line) => {
    if (!String(line).trim()) return;
    pushLog(label ? `${label} ${line}` : line);
  };
  return {
    write(chunk) {
      const lines = (partial + chunk.toString()).split(/\r?\n/);
      partial = lines.pop() ?? "";
      for (const line of lines) keep(line);
    },
    flush() {
      if (partial) keep(partial);
      partial = "";
    },
  };
}

const port = Number(process.env.PORT);
const appPort = Number(process.env.APP_PORT);
/** Idle time before the app sleeps. Mayfly can change it at runtime with POST /__preview_idle. */
let idleMs = Number(process.env.PREVIEW_SLEEP_MS || 20_000);
const script = process.env.PREVIEW_APP_SCRIPT;
const useDocker = process.env.PREVIEW_RUNTIME === "docker";
const containerName = process.env.PREVIEW_CONTAINER || `mayfly-app-${appPort}`;
const image = process.env.PREVIEW_IMAGE || "mayfly-preview:local";
const envId = process.env.PREVIEW_ENV_ID || "";

// A backend beside the website (preview settings → Backend folder): its own container from the same commit, started
// and put to sleep with the website. Requests under apiPath go to it; everything else goes to the website.
const apiImage = useDocker ? process.env.PREVIEW_API_IMAGE || "" : "";
const hasApi = Boolean(apiImage);
const apiPort = Number(process.env.API_PORT);
const apiContainer = process.env.PREVIEW_API_CONTAINER || `mayfly-api-${appPort}`;
const apiPath = /^(\/[A-Za-z0-9][A-Za-z0-9._~-]{0,63}){1,4}$/.test(process.env.PREVIEW_API_PATH || "") ? process.env.PREVIEW_API_PATH : "/api";

/** Whether a request goes to the backend: its path is apiPath or under it. */
function isApiRequest(url) {
  if (!hasApi) return false;
  const pathOnly = String(url || "/").split("?")[0];
  return pathOnly === apiPath || pathOnly.startsWith(`${apiPath}/`);
}

const DEFAULT_MEMORY = "256m";
const DEFAULT_CPUS = "0.5";

/** 128m to 2g, in m or g. Anything else falls back to the default. */
function containerMemory(value) {
  const match = /^(\d+)([mg])$/.exec((value ?? "").trim().toLowerCase());
  if (!match) return DEFAULT_MEMORY;
  const megabytes = Number(match[1]) * (match[2] === "g" ? 1024 : 1);
  return megabytes >= 128 && megabytes <= 2048 ? `${match[1]}${match[2]}` : DEFAULT_MEMORY;
}

/** 0.1 to 4 CPUs. Anything else falls back to the default. */
function containerCpus(value) {
  const text = (value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return DEFAULT_CPUS;
  const cpus = Number(text);
  return cpus >= 0.1 && cpus <= 4 ? String(cpus) : DEFAULT_CPUS;
}

const memory = containerMemory(process.env.PREVIEW_MEMORY);
const cpus = containerCpus(process.env.PREVIEW_CPUS);

let child = null;
/** The backend's docker process, when the preview has one. */
let apiChild = null;
let lastActive = 0;
let booting = null;
let listening = false;
let stopping = null;
/** ISO time of the last transition into asleep (null until the app has slept once). */
let sleptAt = null;
/** ISO time of the last wake from sleep (null until a wake after a sleep). */
let wokeAt = null;
/** Last successful wake duration in milliseconds (null until the first wake). */
let lastWakeMs = null;
/** Epoch ms until which idle sleep is suppressed (0 = normal idle). */
let keepAwakeUntilMs = 0;

function running(proc) {
  return Boolean(proc && proc.exitCode === null && proc.signalCode === null);
}

/** The app is up: the website, and the backend too when there is one. If either stopped, both start again. */
function alive() {
  return running(child) && (!hasApi || running(apiChild));
}

function keepAwakeActive() {
  return keepAwakeUntilMs > Date.now();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        if (!chunks.length) return resolve({});
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

/**
 * Linux/macOS: the app is spawned detached, so it leads its own process group. Killing the negative pid
 * takes down the app and anything it started, and leaves this gate running.
 */
function killAppGroup(pid) {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, "SIGKILL");
      return;
    } catch {
      // no such group, or already gone: try the bare pid
    }
  }
}

function dockerExec(args) {
  return new Promise((resolve) => {
    execFile("docker", args, { windowsHide: true }, () => resolve());
  });
}

/**
 * The backend container's address on Docker's network, where the website's server code reaches it (port 3000, as
 * inside every preview container). Only this machine's containers can reach it, never the internet. Waits for the
 * container to exist (up to 15 seconds), and gives up early if it already stopped. "" when there's none.
 */
async function containerAddress(name, proc) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && running(proc)) {
    const address = await new Promise((resolve) => {
      execFile(
        "docker",
        ["inspect", "--format", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}", name],
        { windowsHide: true, timeout: 5_000 },
        (error, stdout) => resolve(error ? "" : String(stdout).trim().split(/\s+/)[0] || ""),
      );
    });
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return address;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return "";
}

function stopApp() {
  const wasUp = Boolean(booting) || (alive() && listening) || Boolean(child) || Boolean(apiChild);
  listening = false;
  if (wasUp) sleptAt = new Date().toISOString();
  if (useDocker) {
    const pid = child?.pid;
    child = null;
    apiChild = null;
    stopping = dockerExec(["stop", "-t", "1", ...containerNames()]).then(() => {
      if (!pid || process.platform !== "win32") return;
      return new Promise((resolve) => {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
      });
    });
    return;
  }
  if (!child?.pid) {
    child = null;
    return;
  }
  const pid = child.pid;
  child = null;
  if (process.platform !== "win32") {
    killAppGroup(pid);
    return;
  }
  // taskkill is asynchronous. A boot must wait for it, or waitForApp could see the dying old app.
  stopping = new Promise((resolve) => {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
  });
}

/** The containers this gate runs: the website's, then the backend's when there is one. */
function containerNames() {
  return hasApi ? [containerName, apiContainer] : [containerName];
}

function waitForApp(target = appPort) {
  const deadline = Date.now() + 30_000;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const probe = forward(
        { hostname: "127.0.0.1", port: target, path: "/", method: "GET", timeout: 500 },
        (response) => {
          response.resume();
          if (response.statusCode && response.statusCode < 500) {
            resolve();
            return;
          }
          if (Date.now() > deadline) reject(new Error("Preview app did not wake."));
          else setTimeout(tick, 50);
        },
      );
      probe.on("timeout", () => probe.destroy());
      probe.on("error", () => {
        if (Date.now() > deadline) reject(new Error("Preview app did not wake."));
        else setTimeout(tick, 50);
      });
      probe.end();
    };
    tick();
  });
}

// The app sees only PATH, NODE_ENV and PREVIEW_* (plus Windows system variables Node needs), never Mayfly's secrets.
// Mayfly already filters what this gate receives; filtering again here keeps the app safe if the gate is started some other way.
const PASS_THROUGH = ["PATH", "NODE_ENV"];
const WINDOWS_PASS_THROUGH = ["SystemRoot", "windir", "TEMP", "TMP", "ComSpec", "PATHEXT"];

function appEnv() {
  const env = {};
  const names = process.platform === "win32" ? [...PASS_THROUGH, ...WINDOWS_PASS_THROUGH] : PASS_THROUGH;
  for (const name of names) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (name.startsWith("PREVIEW_") && value !== undefined) env[name] = value;
  }
  return env;
}

function gateState() {
  if (booting) return "waking";
  if (alive() && listening) return "awake";
  return "asleep";
}

/**
 * Start one of the preview's containers with the same limits as every preview app: capped memory and CPU, no extra
 * rights, read-only files with a small /tmp, published only where `publish` says. Its output goes to the app log
 * (marked with `label` when there are two apps). The repository's variables are passed by name only.
 */
function startContainer({ name, image: from, publish, env, label, role }) {
  const spawned = spawn(
    "docker",
    [
      "run",
      "--rm",
      "--name",
      name,
      "--label",
      "mayfly.preview=1",
      "--label",
      `mayfly.env=${envId}`,
      "--memory",
      memory,
      "--memory-swap",
      memory,
      "--cpus",
      cpus,
      "--pids-limit",
      "100",
      "--user",
      "1000:1000",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--read-only",
      "--tmpfs",
      "/tmp:rw,size=16m",
      ...publish.flatMap((value) => ["-p", value]),
      "-e",
      "PORT=3000",
      "-e",
      "HOST=0.0.0.0",
      "-e",
      `PREVIEW_REPOSITORY=${process.env.PREVIEW_REPOSITORY ?? ""}`,
      "-e",
      `PREVIEW_PR=${process.env.PREVIEW_PR ?? ""}`,
      "-e",
      `PREVIEW_SHA=${process.env.PREVIEW_SHA ?? ""}`,
      "-e",
      `PREVIEW_BRANCH=${process.env.PREVIEW_BRANCH ?? ""}`,
      ...env.flatMap((value) => ["-e", value]),
      ...Object.keys(appVars).flatMap((variable) => ["-e", variable]),
      from,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...appVars } },
  );
  let dockerLog = "";
  // One splitter per stream so a partial stdout line is not glued onto the next stderr chunk (or the reverse).
  const splitters = [];
  for (const stream of [spawned.stdout, spawned.stderr]) {
    if (!stream) continue;
    const lines = lineSplitter(label);
    splitters.push(lines);
    stream.on("data", (chunk) => {
      dockerLog = (dockerLog + chunk.toString()).slice(-20_000);
      lines.write(chunk);
    });
  }
  const current = () => (role === "backend" ? apiChild : child) === spawned;
  spawned.on("exit", (code) => {
    for (const lines of splitters) lines.flush();
    // stopApp forgets the child before it stops it, so a child that is still current ended on its own.
    const onItsOwn = current();
    const who = role === "app" ? "the app" : `the ${role}`;
    pushLog(onItsOwn ? `--- ${who} stopped${code ? ` with exit code ${code}` : ""} ---` : `--- ${who} went to sleep ---`);
    if (code && onItsOwn) console.error(hideSecrets(dockerLog.trim()));
    if (onItsOwn) {
      if (role === "backend") apiChild = null;
      else child = null;
      listening = false;
    }
  });
  return spawned;
}

function boot() {
  if (booting) return booting;
  if (alive() && listening) return Promise.resolve();
  booting = (async () => {
    const wakeStarted = Date.now();
    // A wake after sleep — first boot after deploy leaves wokeAt unset.
    const wakingFromSleep = Boolean(sleptAt);
    try {
      // Starting a boot counts as activity so the idle reaper cannot kill a slow-starting app.
      lastActive = Date.now();
      if (stopping) await stopping;
      if (!useDocker && !script) throw new Error("PREVIEW_APP_SCRIPT is not set");
      if (useDocker) await dockerExec(["rm", "-f", ...containerNames()]);
      if (useDocker) {
        pushLog(`--- starting ${new Date().toISOString()} ---`);
        // The backend first: the website is told its address, and it's already starting when the website first calls it.
        let apiUrl = "";
        if (hasApi) {
          apiChild = startContainer({
            name: apiContainer,
            image: apiImage,
            publish: [`127.0.0.1:${apiPort}:3000`],
            env: [],
            label: "[backend]",
            role: "backend",
          });
          const address = await containerAddress(apiContainer, apiChild);
          if (address) apiUrl = `http://${address}:3000`;
          else pushLog("--- Mayfly couldn't find the backend's address, so the website starts without PREVIEW_API_URL ---");
        }
        child = startContainer({
          name: containerName,
          image,
          publish: [`127.0.0.1:${appPort}:3000`],
          env: hasApi ? [`PREVIEW_API_PATH=${apiPath}`, ...(apiUrl ? [`PREVIEW_API_URL=${apiUrl}`] : [])] : [],
          label: hasApi ? "[website]" : "",
          role: hasApi ? "website" : "app",
        });
      } else {
        const spawned = spawn(process.execPath, [script], {
          // Own process group on Linux so stopApp can kill the whole app tree without killing the gate.
          detached: process.platform !== "win32",
          windowsHide: true,
          stdio: "ignore",
          env: { ...appEnv(), PORT: String(appPort) },
        });
        child = spawned;
        spawned.on("exit", () => {
          if (child === spawned) {
            child = null;
            listening = false;
          }
        });
      }
      await Promise.all([waitForApp(), ...(hasApi ? [waitForApp(apiPort)] : [])]);
      listening = true;
      lastWakeMs = Math.max(0, Date.now() - wakeStarted);
      if (wakingFromSleep) wokeAt = new Date().toISOString();
      lastActive = Date.now();
    } catch (error) {
      stopApp();
      throw error;
    } finally {
      booting = null;
    }
  })();
  return booting;
}

setInterval(() => {
  if (keepAwakeActive()) return;
  if (alive() && !booting && lastActive > 0 && Date.now() - lastActive >= idleMs) stopApp();
}, 500).unref();

/** Drop headers a preview app must not use to influence Mayfly's proxy policy. */
function appResponseHeaders(incoming) {
  const headers = { ...incoming.headers };
  delete headers["x-mayfly-page"];
  return headers;
}

function appHeaders(req, target = appPort) {
  const headers = { ...req.headers, host: `127.0.0.1:${target}` };
  if (!appIsMayflyDemo) {
    delete headers["x-mayfly-viewer"];
    delete headers["x-mayfly-home"];
  }
  return headers;
}

function proxy(req, res) {
  // The backend's path goes to the backend, as it is (/api/items stays /api/items); everything else to the website.
  const target = isApiRequest(req.url) ? apiPort : appPort;
  const upstream = forward(
    {
      hostname: "127.0.0.1",
      port: target,
      path: req.url,
      method: req.method,
      headers: appHeaders(req, target),
    },
    (response) => {
      // Never forward x-mayfly-page from the app — only this gate may mark Mayfly pages.
      res.writeHead(response.statusCode || 502, appResponseHeaders(response));
      response.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end("Preview failed to wake.");
    }
  });
  req.pipe(upstream);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const wakeLabel = `${escapeHtml(process.env.PREVIEW_REPOSITORY)}#${escapeHtml(process.env.PREVIEW_PR)}`;
const wakeSha = escapeHtml((process.env.PREVIEW_SHA || "").slice(0, 7));

// Self-contained HTML/CSS/JS. Fonts load from Mayfly at /fonts (same origin when opened via /p/...; on a preview's
// own address wakePageFor points them at Mayfly's address).
const wakePage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Waking up this preview</title>
    <style>
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 400; font-display: swap; src: url("/fonts/IBMPlexSans-Regular.woff2") format("woff2"); }
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 500; font-display: swap; src: url("/fonts/IBMPlexSans-Medium.woff2") format("woff2"); }
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 600; font-display: swap; src: url("/fonts/IBMPlexSans-SemiBold.woff2") format("woff2"); }
      @font-face { font-family: "IBM Plex Sans"; font-style: normal; font-weight: 700; font-display: swap; src: url("/fonts/IBMPlexSans-Bold.woff2") format("woff2"); }
      :root {
        color-scheme: light;
        --bg: #efece4; --surface: #f7f5ef; --ink: #1c1915; --muted: #6f685e; --line: #ddd6c8; --soft: #e7e1d4;
        --on-ink: #f7f5ef; --accent: #ef6b42; --band-work: #8a5a12; --band-failed: #8d2e2e;
        --radius: 6px; --radius-lg: 14px; --btn-height: 44px;
      }
      html[data-theme="dark"] {
        color-scheme: dark;
        --bg: #0f1c19; --surface: #17302b; --ink: #e8f0ea; --muted: #9bb0a8; --line: #2a4540; --soft: #2a4a42;
        --on-ink: #0f1c19; --accent: #ef6b42; --band-work: #8a5a12; --band-failed: #8d2e2e;
      }
      @media (prefers-color-scheme: dark) {
        html:not([data-theme="light"]) {
          --bg: #0f1c19; --surface: #17302b; --ink: #e8f0ea; --muted: #9bb0a8; --line: #2a4540; --soft: #2a4a42;
          --on-ink: #0f1c19; --accent: #ef6b42; --band-work: #8a5a12; --band-failed: #8d2e2e;
        }
      }
      * { box-sizing: border-box; }
      body {
        margin: 0; min-height: 100vh; display: grid; justify-items: center; align-content: start; gap: 1rem;
        padding: 1.25rem 1rem 2rem; background: var(--bg); color: var(--ink);
        font-family: "IBM Plex Sans", "Segoe UI", sans-serif; font-size: 16px; line-height: 1.45;
      }
      .mayfly-strip {
        width: min(36rem, 100%); display: inline-flex; align-items: center; gap: 0.5rem;
        padding: 0.65rem 0.9rem; border: 1px solid var(--line); border-radius: var(--radius-lg);
        background: var(--surface); color: var(--ink); text-decoration: none; font-weight: 700; letter-spacing: -0.03em;
      }
      .mayfly-mark { width: 1.35rem; height: 1.2rem; color: var(--accent); flex: none; }
      .card { width: min(36rem, 100%); overflow: hidden; border: 2px solid var(--band-work); border-radius: var(--radius-lg); background: var(--surface); }
      .card[data-failed="true"] { border-color: var(--band-failed); }
      .band { padding: 0.9rem 1.1rem; background: var(--band-work); color: #fff; }
      .band.failed { background: var(--band-failed); }
      .word { margin: 0; font-size: 0.78rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
      h1 { margin: 0.2rem 0 0; font-size: 1.15rem; font-weight: 600; color: #fff; }
      .body { padding: 1.15rem 1.15rem 1.3rem; }
      .meta { margin: 0; color: var(--muted); }
      .sha { font-family: ui-monospace, monospace; }
      .spinner { width: 28px; height: 28px; margin: 1rem 0; border: 3px solid var(--line); border-top-color: var(--band-work); border-radius: 50%; animation: spin 0.9s linear infinite; }
      a { color: var(--ink); }
      a.back {
        display: inline-flex; align-items: center; justify-content: center; min-height: var(--btn-height);
        margin-top: 1rem; padding: 0.5rem 0.85rem; border: 1px solid var(--ink); border-radius: var(--radius);
        background: var(--ink); color: var(--on-ink); font-weight: 600; text-decoration: none;
      }
      [hidden] { display: none; }
      @keyframes spin { to { transform: rotate(360deg); } }
    </style>
    <script>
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
      })();
    </script>
  </head>
  <body>
    <a class="mayfly-strip" href="/">
      <svg class="mayfly-mark" viewBox="0 0 40 36" aria-hidden="true">
        <path d="M19 30V13M20 18C-1 13 1-5 16 9l4 9C41-3 43 12 21 20M20 20C1 15 6 31 18 25M22 20c19-8 13 12 0 5M17 7l-3-5m8 5 4-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
      </svg>
      Mayfly
    </a>
    <main class="card" id="card">
      <div id="waking">
        <header class="band">
          <p class="word">Waking</p>
          <h1>Waking up this preview</h1>
        </header>
        <div class="body">
          <p class="meta">${wakeLabel} <span class="sha">${wakeSha}</span></p>
          <div class="spinner" aria-hidden="true"></div>
          <p class="meta" role="status"><span id="elapsed">0</span>s</p>
          <a class="back" href="__BACK_HREF__">__BACK_LABEL__</a>
        </div>
      </div>
      <div id="failed" hidden>
        <header class="band failed">
          <p class="word">Failed</p>
          <h1>Couldn't wake this preview</h1>
        </header>
        <div class="body">
          <p class="meta">${wakeLabel} <span class="sha">${wakeSha}</span></p>
          <p><a id="retry" href="">Retry</a></p>
          <a class="back" href="__BACK_HREF__">__BACK_LABEL__</a>
        </div>
      </div>
    </main>
    <script>
      (function () {
        var started = Date.now();
        var timer = null;
        function stop(failed) {
          clearInterval(timer);
          if (failed) {
            document.getElementById("waking").hidden = true;
            document.getElementById("failed").hidden = false;
            document.getElementById("card").setAttribute("data-failed", "true");
            document.getElementById("retry").href = location.href;
          }
        }
        function tick() {
          var seconds = Math.floor((Date.now() - started) / 1000);
          document.getElementById("elapsed").textContent = String(seconds);
          if (seconds >= 45) return stop(true);
          fetch(location.href, { headers: { "X-Mayfly-Probe": "1" }, cache: "no-store" })
            .then(function (response) { return response.json(); })
            .then(function (body) {
              if (body && body.state === "awake") {
                stop(false);
                var next = location.pathname + location.search;
                location.replace(next);
              }
            })
            .catch(function () {});
        }
        timer = setInterval(tick, 1000);
      })();
    </script>
  </body>
</html>`;

/**
 * Where "Back" goes on this gate's own pages and Mayfly's demo app: Admin for a signed-in admin, the board for
 * everyone else. Mayfly's proxy says which (x-mayfly-viewer: admin); the page can't tell, because it's sandboxed.
 */
function backFor(req) {
  return req.headers["x-mayfly-viewer"] === "admin"
    ? { href: "/admin?from=preview", label: "Back to admin" }
    : { href: "/board?from=preview", label: "Back to board" };
}

/**
 * Mayfly's address when this preview is served on its own address (PREVIEW_OWN_PORTS=1), else "". Mayfly's proxy
 * sends it as x-mayfly-home; links and fonts on this gate's own pages then point there instead of into the app.
 */
function homeFor(req) {
  const value = req.headers["x-mayfly-home"];
  return typeof value === "string" && /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value) ? value : "";
}

function wakePageFor(req) {
  const back = backFor(req);
  const home = homeFor(req);
  return wakePage
    .replaceAll("__BACK_HREF__", home + back.href)
    .replaceAll("__BACK_LABEL__", back.label)
    .replaceAll('href="/"', `href="${home}/"`)
    .replaceAll('url("/fonts/', `url("${home}/fonts/`);
}

// Only Mayfly's own demo app reads x-mayfly-viewer. A pull request's own app never gets it.
const appIsMayflyDemo = !useDocker || image === "mayfly-preview:local";

function wantsHtml(req) {
  return String(req.headers.accept || "").toLowerCase().includes("text/html");
}

const server = createServer((req, res) => {
  const pathOnly = (req.url || "/").split("?")[0];
  // Status must stay non-waking and must not count as activity.
  if (pathOnly === "/__preview_status") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(
      JSON.stringify({
        state: gateState(),
        sleepSeconds: idleMs / 1000,
        lastWakeMs: lastWakeMs == null ? null : lastWakeMs,
        sleptAt,
        wokeAt,
      }),
    );
    return;
  }
  // The app's recent output. Read-only, never boots the app, and not counted as activity.
  if (req.method === "GET" && pathOnly === "/__preview_logs") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ state: gateState(), lines: appLog, seq: appLogSeq }));
    return;
  }
  if (req.method === "POST" && pathOnly === "/__preview_sleep") {
    stopApp();
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ state: "asleep" }));
    return;
  }
  // Private control (the public /p/ proxy blocks every /__preview_* path except GET status).
  if (req.method === "POST" && pathOnly === "/__preview_idle") {
    readJsonBody(req)
      .then((body) => {
        const seconds = body && typeof body.seconds === "number" ? body.seconds : NaN;
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
          res.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: "seconds must be a whole number from 1 to 86400." }));
          return;
        }
        idleMs = seconds * 1000;
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ sleepSeconds: seconds }));
      })
      .catch(() => {
        if (!res.headersSent) {
          res.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: "Invalid JSON body." }));
        }
      });
    return;
  }
  if (req.method === "POST" && pathOnly === "/__preview_keepawake") {
    readJsonBody(req)
      .then((body) => {
        const raw = body && typeof body.until === "string" ? body.until.trim() : "";
        if (!raw) {
          keepAwakeUntilMs = 0;
        } else {
          const parsed = Date.parse(raw);
          keepAwakeUntilMs = Number.isFinite(parsed) && parsed > Date.now() ? parsed : 0;
        }
        if (keepAwakeActive()) {
          // Stay running for the keep-awake window; start if currently asleep.
          boot().catch(() => {});
          lastActive = Date.now();
        }
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(
          JSON.stringify({
            keepAwakeUntil: keepAwakeActive() ? new Date(keepAwakeUntilMs).toISOString() : null,
            state: gateState(),
          }),
        );
      })
      .catch(() => {
        if (!res.headersSent) {
          res.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: "Invalid JSON body." }));
        }
      });
    return;
  }
  // Probes report state only: they never boot and never count as activity.
  if (req.headers["x-mayfly-probe"] !== undefined) {
    const state = alive() && listening ? "awake" : booting ? "waking" : "asleep";
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ state }));
    return;
  }
  // Browser navigation to a sleeping preview: start the boot, answer immediately.
  // x-mayfly-page tells Mayfly's /p/ proxy to skip the preview sandbox so this page can poll and reload.
  if (req.method === "GET" && wantsHtml(req) && !(alive() && listening)) {
    boot().catch(() => {});
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-mayfly-page": "waking",
    });
    res.end(wakePageFor(req));
    return;
  }
  boot()
    .then(() => {
      lastActive = Date.now();
      proxy(req, res);
    })
    .catch(() => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
        res.end("Preview failed to wake.");
      }
    });
});

server.listen(port, "127.0.0.1");

// The deployer sends SIGTERM to this gate's process group on destroy. The app lives in its own group,
// so take it down here; otherwise it would outlive the gate.
if (process.platform !== "win32") {
  const shutdown = () => {
    if (useDocker) {
      execFile("docker", ["stop", "-t", "1", ...containerNames()], { windowsHide: true }, () => process.exit(0));
      return;
    }
    if (child?.pid) killAppGroup(child.pid);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGHUP", shutdown);
}

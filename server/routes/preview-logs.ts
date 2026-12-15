import { Router, type Request, type Response } from "express";
import { checkAdmin } from "@/lib/admin";
import { summarizeFailure } from "@/lib/build-log";
import { getAppLog, getEnvironment } from "@/lib/lifecycle";
import { buildFeed, newGateLines, watchBuildFeed } from "@/lib/live-logs";
import { maskLines, secretValues } from "@/lib/log-mask";
import { envFromSettings, settingsFor } from "@/lib/preview-settings";
import { ownsRepository } from "@/lib/preview-share";
import { loadState } from "@/lib/store";
import type { Environment } from "@/lib/types";
import { HISTORY_MS, SAMPLE_EVERY_MS, usageHistory } from "@/lib/usage-history";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * A preview's Logs and Usage tabs: its build log and what its app prints, live, and its CPU and memory over the
 * last two hours. Only the Mayfly admin and the signed-in team of the account that owns the repository may see
 * them; everyone else gets the same "not found" as for a preview that doesn't exist. Every line is masked
 * (log-mask.ts) before it leaves the server.
 */
export const previewLogsRouter = Router();

/** How often a live app log asks the preview for new lines. */
const APP_POLL_MS = 2000;
/** A live log ends after this long; the browser reconnects at once, and access is checked again then. */
const STREAM_MAX_MS = 10 * 60 * 1000;
/** Access (and the secrets to hide) is also checked again this often during a stream. */
const RECHECK_MS = 60 * 1000;
const HEARTBEAT_MS = 20 * 1000;
/** Live logs open at once, per person and in all. */
const PER_VIEWER = 6;
const OVERALL = 200;

function headerOf(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

function parseId(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id && id.length <= 100 ? id : null;
}

function isAdmin(req: Request) {
  return checkAdmin({ method: "GET", header: headerOf(req) }) === null;
}

/** The preview, when this request may see its logs and usage; null otherwise (and for a preview that isn't there). */
async function watchable(req: Request): Promise<Environment | null> {
  const id = parseId(req.params.id);
  if (!id) return null;
  const env = await getEnvironment(id);
  if (!env) return null;
  if (isAdmin(req)) return env;
  return (await ownsRepository(req.headers, env.repository)) ? env : null;
}

function notFound(res: Response) {
  sendJson(res, { ok: false, code: "not_found", error: "No preview with that id, or it isn't yours." }, 404);
}

/** The repository's preview variable values (build and runtime), to hide wherever they show up. */
async function knownSecrets(repository: string): Promise<string[]> {
  try {
    const state = await loadState();
    const env = envFromSettings(settingsFor(state.previewSettings, repository));
    return secretValues([...Object.values(env.runtime), ...Object.values(env.build)]);
  } catch {
    return [];
  }
}

// ── Open live logs, counted so one person (or a script) can't hold hundreds open ─────────────────────────────────

const open = ((globalThis as unknown as { __mayflyLogStreams?: Map<string, number> }).__mayflyLogStreams ??= new Map());

async function viewerKey(req: Request) {
  if (isAdmin(req)) return "admin";
  const { currentUser } = await import("./auth");
  const user = await currentUser(req);
  return user ? `user:${user.id}` : `ip:${req.ip ?? "unknown"}`;
}

function totalOpen() {
  let total = 0;
  for (const count of open.values()) total += count;
  return total;
}

// ── Routes ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** GET /api/environments/:id/logs: what the preview's app printed, once (the Refresh button). */
previewLogsRouter.get(
  "/api/environments/:id/logs",
  asyncHandler(async (req, res) => {
    const env = await watchable(req);
    if (!env) return notFound(res);
    const result = await getAppLog(env.id);
    if (!result.ok) {
      sendJson(res, result, result.code === "not_found" ? 404 : 409);
      return;
    }
    sendJson(res, { ...result, lines: maskLines(result.lines, await knownSecrets(env.repository)) });
  }),
);

/** GET /api/environments/:id/usage: CPU and memory readings from the last two hours, oldest first. */
previewLogsRouter.get(
  "/api/environments/:id/usage",
  asyncHandler(async (req, res) => {
    const env = await watchable(req);
    if (!env) return notFound(res);
    sendJson(res, {
      ok: true,
      everySeconds: SAMPLE_EVERY_MS / 1000,
      windowSeconds: HISTORY_MS / 1000,
      samples: usageHistory(env.repository, env.prNumber),
    });
  }),
);

/**
 * GET /api/environments/:id/logs/stream?source=build|app: a live log (Server-Sent Events).
 *   event "lines"  {lines: string[], reset: boolean}  reset means "replace what you have"
 *   event "status" {state, message?}                  build: running/succeeded/failed/none; app: awake/asleep/...
 */
previewLogsRouter.get(
  "/api/environments/:id/logs/stream",
  asyncHandler(async (req, res) => {
    const source = req.query.source === "app" ? "app" : req.query.source === "build" ? "build" : null;
    if (!source) {
      sendJson(res, { ok: false, code: "invalid", error: "source must be build or app." }, 400);
      return;
    }
    const env = await watchable(req);
    if (!env) return notFound(res);

    const key = await viewerKey(req);
    if ((open.get(key) ?? 0) >= PER_VIEWER || totalOpen() >= OVERALL) {
      sendJson(res, { ok: false, code: "busy", error: "Too many live logs are open. Close one and try again." }, 429);
      return;
    }
    open.set(key, (open.get(key) ?? 0) + 1);

    res.status(200);
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      // Tell a proxy in front (nginx) not to hold the stream back.
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    res.write("retry: 3000\n\n");

    let closed = false;
    const timers: ReturnType<typeof setInterval>[] = [];
    let stopWatching: (() => void) | null = null;
    const send = (event: string, data: unknown) => {
      if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const close = () => {
      if (closed) return;
      closed = true;
      for (const timer of timers) clearInterval(timer);
      stopWatching?.();
      const left = (open.get(key) ?? 1) - 1;
      if (left > 0) open.set(key, left);
      else open.delete(key);
      res.end();
    };
    req.on("close", close);
    timers.push(setTimeout(close, STREAM_MAX_MS) as unknown as ReturnType<typeof setInterval>);
    timers.push(setInterval(() => !closed && res.write(": still here\n\n"), HEARTBEAT_MS));

    let known = await knownSecrets(env.repository);
    // Signed out, removed from the team, or the repository moved to another client: the stream stops.
    timers.push(
      setInterval(() => {
        void (async () => {
          const still = await watchable(req).catch(() => null);
          if (!still) {
            send("status", { state: "ended", message: "You no longer have access to this preview." });
            close();
            return;
          }
          known = await knownSecrets(env.repository);
        })();
      }, RECHECK_MS),
    );

    if (source === "build") {
      const feed = buildFeed(env.id);
      if (feed && feed.startedAt > 0) {
        send("lines", { lines: feed.lines.map((line) => line.text), reset: true });
        send("status", { state: feed.ok === null ? "running" : feed.ok ? "succeeded" : "failed", startedAt: feed.startedAt });
      } else if (env.status === "failed" && env.error) {
        // Built before Mayfly last started: the failed build's last lines, as kept on the preview.
        const failure = summarizeFailure(env.error);
        send("lines", { lines: maskLines([failure.headline, ...failure.log], known), reset: true });
        send("status", { state: "failed" });
      } else {
        send("lines", { lines: [], reset: true });
        send("status", { state: "none", message: "No build since Mayfly last started. The next build shows here as it happens." });
      }
      // Lines are masked as they're added (live-logs.ts); mask again with the newest values, in case they changed.
      stopWatching = watchBuildFeed(env.id, (event) => {
        if (event.kind === "reset") {
          send("lines", { lines: [], reset: true });
          send("status", { state: "running", startedAt: Date.now() });
        } else if (event.kind === "line") {
          send("lines", { lines: maskLines([event.line.text], known), reset: false });
        } else {
          send("status", { state: event.ok ? "succeeded" : "failed" });
        }
      });
      return;
    }

    // What the app prints: ask the preview's gate every two seconds and pass on only the new lines.
    let previous: { seq: number | null; lines: string[] } | null = null;
    let lastState = "";
    let polling = false;
    const poll = async () => {
      if (closed || polling) return;
      polling = true;
      const result = await getAppLog(env.id).catch(() => null);
      polling = false;
      if (closed) return;
      if (!result || !result.ok) {
        const message = result && !result.ok ? result.error : "Couldn't reach this preview to read its output.";
        if (lastState !== `x:${message}`) send("status", { state: "unavailable", message });
        lastState = `x:${message}`;
        return;
      }
      if (lastState !== result.state) send("status", { state: result.state });
      lastState = result.state;
      const current = { lines: result.lines, seq: result.seq };
      const fresh = newGateLines(current, previous);
      previous = { seq: typeof current.seq === "number" ? current.seq : null, lines: current.lines };
      if (fresh.reset || fresh.lines.length > 0) send("lines", { lines: maskLines(fresh.lines, known), reset: fresh.reset });
    };
    await poll();
    timers.push(setInterval(() => void poll(), APP_POLL_MS));
  }),
);

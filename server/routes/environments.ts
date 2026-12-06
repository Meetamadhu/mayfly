import { Router } from "express";
import { checkAdmin } from "@/lib/admin";
import {
  destroyEnvironment,
  extendEnvironment,
  getAppLog,
  getEnvironment,
  getOverview,
  keepAwakeEnvironment,
  rebuildEnvironment,
  keepAwakeOffEnvironment,
  reap,
  recordActivity,
  sleepEnvironment,
} from "@/lib/lifecycle";
import { publicEnvironment, publicOverview } from "@/lib/public-view";
import { overviewFor, reposOf } from "@/lib/ownership";
import { loadState } from "@/lib/store";
import { currentUser } from "./auth";
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson, sendLifecycle } from "../lib/respond";

export const environmentsRouter = Router();

function headerOf(req: { headers: Record<string, string | string[] | undefined> }) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

function parseId(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const id = value.trim();
  if (!id || id.length > 100) return null;
  return id;
}

/** Signed-in admins see everything; everyone else gets the trimmed public view. */
function isAdmin(req: { method: string; headers: Record<string, string | string[] | undefined> }) {
  return checkAdmin({ method: req.method, header: headerOf(req) }) === null;
}

environmentsRouter.get(
  "/api/environments",
  asyncHandler(async (req, res) => {
    const overview = await getOverview();
    if (isAdmin(req)) {
      sendJson(res, overview);
      return;
    }
    // A signed-in user sees only their own repositories' previews; visitors keep the public board.
    const user = await currentUser(req);
    if (user) {
      const state = await loadState();
      sendJson(res, publicOverview(overviewFor(overview, reposOf(state.repoOwners, user.id))));
      return;
    }
    sendJson(res, publicOverview(overview));
  }),
);

environmentsRouter.get(
  "/api/environments/:id",
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      sendJson(res, { ok: false, code: "invalid", error: "Invalid environment id." }, 400);
      return;
    }
    const environment = await getEnvironment(id);
    if (!environment) {
      sendJson(res, { ok: false, code: "not_found", error: "No environment with that id." }, 404);
      return;
    }
    sendJson(res, { ok: true, environment: isAdmin(req) ? environment : publicEnvironment(environment) });
  }),
);

/** GET /api/environments/:id/logs: what the preview's app printed. Admins only, since it can hold anything the app logs. */
environmentsRouter.get(
  "/api/environments/:id/logs",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      sendJson(res, { ok: false, code: "invalid", error: "Invalid environment id." }, 400);
      return;
    }
    const result = await getAppLog(id);
    sendJson(res, result, result.ok ? 200 : result.code === "not_found" ? 404 : 409);
  }),
);

environmentsRouter.post(
  "/api/environments/:id",
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      sendJson(res, { ok: false, code: "invalid", error: "Invalid environment id." }, 400);
      return;
    }

    const action = typeof req.query.action === "string" ? req.query.action : null;
    const wait = req.query.wait === "1";

    if (
      action === "destroy" ||
      action === "sleep" ||
      action === "activity" ||
      action === "extend" ||
      action === "keep_awake" ||
      action === "keep_awake_off" ||
      action === "rebuild"
    ) {
      const denied = checkAdmin({ method: req.method, header: headerOf(req) });
      if (denied) {
        sendJson(res, denied.body, denied.status);
        return;
      }
    }

    if (action === "destroy") {
      sendLifecycle(res, await destroyEnvironment(id, "manual", { wait }));
      return;
    }
    // Admins only (checked above): build the preview's current commit again.
    if (action === "rebuild") {
      sendLifecycle(res, await rebuildEnvironment(id, { wait }));
      return;
    }
    if (action === "sleep") {
      sendLifecycle(res, await sleepEnvironment(id));
      return;
    }
    if (action === "activity") {
      sendLifecycle(res, await recordActivity(id));
      return;
    }
    if (action === "extend") {
      const hoursRaw = typeof req.query.hours === "string" ? req.query.hours : "";
      if (!/^-?\d+$/.test(hoursRaw)) {
        sendJson(res, { ok: false, code: "invalid", error: "hours must be an integer." }, 400);
        return;
      }
      const hours = Number(hoursRaw);
      sendLifecycle(res, await extendEnvironment(id, hours));
      return;
    }
    if (action === "keep_awake") {
      const hoursRaw = typeof req.query.hours === "string" ? req.query.hours : "";
      if (!/^\d+$/.test(hoursRaw)) {
        sendJson(res, { ok: false, code: "invalid", error: "hours must be 1, 2, 4, or 8." }, 400);
        return;
      }
      const hours = Number(hoursRaw);
      sendLifecycle(res, await keepAwakeEnvironment(id, hours));
      return;
    }
    if (action === "keep_awake_off") {
      sendLifecycle(res, await keepAwakeOffEnvironment(id));
      return;
    }

    sendJson(res, { ok: false, code: "invalid", error: "Unknown action." }, 400);
  }),
);

environmentsRouter.post(
  "/api/reaper",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    sendJson(res, await reap());
  }),
);

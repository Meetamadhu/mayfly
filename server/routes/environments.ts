import { accountIdOf } from "@/lib/teams";
import { Router } from "express";
import { checkAdmin, originMatchesHost } from "@/lib/admin";
import {
  destroyEnvironment,
  extendEnvironment,
  getEnvironment,
  getOverview,
  keepAwakeEnvironment,
  rebuildEnvironment,
  keepAwakeOffEnvironment,
  reap,
  recordActivity,
  sleepEnvironment,
} from "@/lib/lifecycle";
import { publicEnvironment, publicOverview, withPublicDemoEnvironment, withPublicDemoName } from "@/lib/public-view";
import { overviewFor, reposOf, repoKey } from "@/lib/ownership";
import { ownsRepository } from "@/lib/preview-share";
import { getConfig } from "@/lib/config";
import type { Overview } from "@/lib/types";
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

/** What a visitor gets: the built-in demo preview only (no customers' previews or usage). */
function visitorOverview(overview: Overview): Overview {
  const demo = getConfig().demo;
  const repos = new Set(demo ? [repoKey(demo.repository)] : []);
  const shown = overviewFor(overview, repos);
  const environments = shown.environments.filter((env) => demo && env.prNumber === demo.prNumber);
  // The headline counts stay (the landing page shows how many previews are live); no names or usage go with them.
  return { ...shown, summary: overview.summary, environments, deployments: shown.deployments.filter((d) => demo && d.prNumber === demo.prNumber) };
}

/** Adds the built-in demo preview (DEMO_PREVIEW) to someone's own list, so every signed-in user can try one. */
function withDemo(shown: Overview, overview: Overview): Overview {
  const demo = getConfig().demo;
  if (!demo) return shown;
  const isDemo = (item: { repository: string; prNumber: number }) =>
    repoKey(item.repository) === repoKey(demo.repository) && item.prNumber === demo.prNumber;
  const environments = shown.environments.some(isDemo) ? shown.environments : [...shown.environments, ...overview.environments.filter(isDemo)];
  const deployments = shown.deployments.some(isDemo) ? shown.deployments : [...shown.deployments, ...overview.deployments.filter(isDemo)];
  return { ...shown, environments, deployments };
}

/** Repositories given to an account, with that account's name. An admin sees every allotment; a client sees their own. */
function repoAccountsOf(state: Awaited<ReturnType<typeof loadState>>, userId: string | null) {
  const owners = state.repoOwners ?? {};
  const users = state.users ?? [];
  const nameOf = (id: string) => users.find((user) => user.id === id)?.name ?? "An account";
  if (userId) {
    const id = accountIdOf(users, userId);
    return [...reposOf(owners, id)].sort().map((repository) => ({ repository, account: nameOf(id) }));
  }
  return Object.entries(owners)
    .filter(([, id]) => !id.startsWith("gh:"))
    .map(([repository, id]) => ({ repository, account: nameOf(id) }))
    .sort((a, b) => a.repository.localeCompare(b.repository));
}

environmentsRouter.get(
  "/api/environments",
  asyncHandler(async (req, res) => {
    const overview = await getOverview();
    if (isAdmin(req)) {
      const state = await loadState();
      sendJson(res, { ...overview, viewer: "admin", repoAccounts: repoAccountsOf(state, null) });
      return;
    }
    // A signed-in user sees only their own repositories' previews; visitors keep the public board.
    const user = await currentUser(req);
    if (user) {
      const state = await loadState();
      const accountId = accountIdOf(state.users, user.id);
      // Their own previews (totals and usage are theirs only), plus the demo preview to try.
      const own = overviewFor(overview, reposOf(state.repoOwners, accountId));
      const shown = publicOverview(withDemo(own, overview));
      // The team may read the comments on its own previews (/api/feedback lets them too), so the details list them.
      const comments = new Map(own.environments.map((env) => [env.id, env.feedback]));
      const environments = shown.environments.map((env) => (comments.get(env.id)?.length ? { ...env, feedback: comments.get(env.id) } : env));
      sendJson(res, {
        ...withPublicDemoName({ ...shown, environments }, getConfig().demo),
        viewer: "user",
        repoAccounts: repoAccountsOf(state, user.id),
      });
      return;
    }
    // Visitors don't see customers' previews: only the built-in demo, if there is one, and a sign-in prompt.
    sendJson(res, { ...withPublicDemoName(publicOverview(visitorOverview(overview)), getConfig().demo), viewer: "visitor" });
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
    sendJson(res, { ok: true, environment: isAdmin(req) ? environment : withPublicDemoEnvironment(publicEnvironment(environment), getConfig().demo) });
  }),
);

// GET /api/environments/:id/logs (and the live logs and usage) are in preview-logs.ts.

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

    // Clients (the account that owns the repository, and its team) may extend their own previews. The admin's limits on
    // extensions and total lifetime apply to them too. A visitor falls through to the admin check, which refuses them.
    const client = action === "extend" && !isAdmin(req) && Boolean(await currentUser(req));
    if (client) {
      if (!originMatchesHost(headerOf(req))) {
        sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
        return;
      }
      const env = await getEnvironment(id);
      if (!env || !(await ownsRepository(req.headers, env.repository))) {
        sendJson(res, { ok: false, code: "not_found", error: "No preview with that id, or it isn't yours." }, 404);
        return;
      }
    }

    if (
      !client &&
      (action === "destroy" ||
        action === "sleep" ||
        action === "activity" ||
        action === "extend" ||
        action === "keep_awake" ||
        action === "keep_awake_off" ||
        action === "rebuild")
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
      const result = await extendEnvironment(id, hours);
      sendLifecycle(res, client && "environment" in result && result.environment ? { ...result, environment: publicEnvironment(result.environment) } : result);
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

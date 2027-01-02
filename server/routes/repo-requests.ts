import express, { Router, type Request, type Response } from "express";
import { randomBytes } from "node:crypto";
import { cookieFrom, USER_COOKIE, userIdFromSession, type User } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { repositoryAllowed } from "@/lib/config";
import { repoKey, reposOf } from "@/lib/ownership";
import { ledgerOf } from "@/lib/ledger";
import { currentPlan } from "@/lib/plans";
import { cleanNote, MAX_PENDING_PER_ACCOUNT, parseRepository, type RepoRequest } from "@/lib/repo-requests";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { accountIdOf, canManageTeam } from "@/lib/teams";
import { logAccount } from "@/lib/account-log";
import { isLiveStatus } from "@/lib/types";
import { createLimiter } from "@/lib/contact";
import { cleanReason } from "@/lib/deleted-accounts";
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson } from "../lib/respond";
import { emailRepoAnswer } from "../lib/repo-answer";

/**
 * Clients ask for their repositories to be connected; the admin approves or declines. On a plan with a repository
 * limit (the Sandbox), connected repositories and waiting requests count towards it together.
 *   GET    /api/repos                         the account's repositories and its pending requests (any team member)
 *   POST   /api/repos/requests                { repository, note? } owner or team admin asks for a repository
 *   DELETE /api/repos/requests/:id            owner or team admin cancels a pending request
 *   GET    /api/admin/repo-requests           every pending request, with the account's name
 *   POST   /api/admin/repo-requests/:id       { approve: boolean, reason? } approve (the repository becomes the account's) or
 *                                             decline, and email whoever asked. The reason goes in that email and in
 *                                             the account's activity log
 */
export const repoRequestsRouter = Router();

const json = express.json({ limit: "4kb" });
const requestsPerAccount = createLimiter(30, 60 * 60 * 1000);

function withJson(req: Request, res: Response, next: () => void) {
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 400);
      return;
    }
    next();
  });
}

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

async function signedIn(req: Request, res: Response): Promise<{ user: User; state: State; accountId: string } | null> {
  const id = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  const state = await loadState();
  const user = id ? state.users?.find((item) => item.id === id) : undefined;
  if (!user) {
    sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your repositories." }, 401);
    return null;
  }
  if (req.method !== "GET" && !originMatchesHost(header(req))) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return null;
  }
  return { user, state, accountId: accountIdOf(state.users, user.id) };
}

function previewsOf(state: State, repository: string) {
  return state.environments.filter((env) => repoKey(env.repository) === repository && isLiveStatus(env.status)).length;
}

function requestView(request: RepoRequest, state: State) {
  const by = state.users?.find((item) => item.id === request.requestedBy);
  return {
    id: request.id,
    repository: request.repository,
    at: request.at,
    by: by?.name ?? "Someone",
    ...(request.note ? { note: request.note } : {}),
  };
}

const repoCount = (n: number) => `${n} ${n === 1 ? "repository" : "repositories"}`;

/** The account's plan limit on repositories, or null on a plan without one. */
function repoLimit(state: State, accountId: string) {
  const plan = currentPlan(ledgerOf(state, accountId).plan);
  if (plan.maxRepositories === null) return null;
  const connected = reposOf(state.repoOwners, accountId);
  const waiting = (state.repoRequests ?? []).filter((item) => item.accountId === accountId && !connected.has(item.repository));
  return { plan: plan.name, max: plan.maxRepositories, connected, waiting };
}

/** What the admin is told when approving would put the account over its plan's limit. */
function overLimitOnApproval(state: State, request: RepoRequest) {
  const limit = repoLimit(state, request.accountId);
  if (!limit || limit.connected.has(request.repository) || limit.connected.size < limit.max) return null;
  return `This account is on the ${limit.plan}, which includes ${repoCount(limit.max)}, and already has ${[...limit.connected].sort().join(", ")}. Decline this request, or approve it once they move to Pay as you go.`;
}

repoRequestsRouter.get(
  "/api/repos",
  asyncHandler(async (req, res) => {
    const who = await signedIn(req, res);
    if (!who) return;
    const { state, accountId, user } = who;
    const repositories = [...reposOf(state.repoOwners, accountId)].sort().map((repository) => ({
      repository,
      previews: previewsOf(state, repository),
      building: repositoryAllowed(repository),
    }));
    const requests = (state.repoRequests ?? []).filter((item) => item.accountId === accountId).map((item) => requestView(item, state));
    const limit = repoLimit(state, accountId);
    sendJson(res, {
      ok: true,
      repositories,
      requests,
      canRequest: canManageTeam(state.users, user.id),
      limit: limit ? { plan: limit.plan, max: limit.max } : null,
    });
  }),
);

repoRequestsRouter.post(
  "/api/repos/requests",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await signedIn(req, res);
    if (!who) return;
    if (!canManageTeam(who.state.users, who.user.id)) {
      sendJson(res, { ok: false, code: "team_member", error: "Ask your team owner or a team admin to add repositories." }, 403);
      return;
    }
    const body = (req.body ?? {}) as { repository?: unknown; note?: unknown };
    const repository = parseRepository(body.repository);
    if (!repository) {
      sendJson(res, { ok: false, code: "invalid", field: "repository", error: "Give the repository as owner/name, for example acme/website." }, 400);
      return;
    }
    if (!requestsPerAccount(who.accountId)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many requests just now. Try again later." }, 429);
      return;
    }
    const note = cleanNote(body.note);
    const result = await exclusive(async () => {
      const state = await loadState();
      const owner = state.repoOwners?.[repository];
      if (owner === who.accountId) return { error: "That repository is already connected to your account.", code: "already_yours" } as const;
      // Don't say whose it is: another client's repositories are theirs to keep private.
      if (owner) return { error: "That repository is already connected to another account. Contact us if it should be yours.", code: "taken" } as const;
      const pending = (state.repoRequests ?? []).filter((item) => item.accountId === who.accountId);
      if (pending.some((item) => item.repository === repository)) return { error: "You've already asked for that repository.", code: "duplicate" } as const;
      const limit = repoLimit(state, who.accountId);
      if (limit && limit.connected.size + limit.waiting.length >= limit.max) {
        const next = limit.connected.size >= limit.max ? "Move to Pay as you go to add more." : "Cancel your waiting request to ask for another, or move to Pay as you go to add more.";
        return { error: `The ${limit.plan} includes ${repoCount(limit.max)}. ${next}`, code: "plan_limit" } as const;
      }
      if (pending.length >= MAX_PENDING_PER_ACCOUNT) return { error: `You can have ${MAX_PENDING_PER_ACCOUNT} requests waiting at once.`, code: "too_many" } as const;
      const request: RepoRequest = {
        id: `rr_${randomBytes(9).toString("hex")}`,
        repository,
        accountId: who.accountId,
        requestedBy: who.user.id,
        at: new Date().toISOString(),
        ...(note ? { note } : {}),
      };
      state.repoRequests = [...(state.repoRequests ?? []), request];
      logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "repo_requested", detail: `Asked to connect ${repository}` });
      await saveState(state);
      return { request, state } as const;
    });
    if ("error" in result) {
      sendJson(res, { ok: false, code: result.code, error: result.error }, 409);
      return;
    }
    console.log(`[repos] account ${who.accountId} asked to connect ${repository}`);
    sendJson(res, { ok: true, request: requestView(result.request, result.state) }, 201);
  }),
);

repoRequestsRouter.delete(
  "/api/repos/requests/:id",
  asyncHandler(async (req, res) => {
    const who = await signedIn(req, res);
    if (!who) return;
    if (!canManageTeam(who.state.users, who.user.id)) {
      sendJson(res, { ok: false, code: "team_member", error: "Ask your team owner or a team admin." }, 403);
      return;
    }
    const id = String(req.params.id ?? "");
    const removed = await exclusive(async () => {
      const state = await loadState();
      const found = (state.repoRequests ?? []).find((item) => item.id === id && item.accountId === who.accountId);
      if (!found) return null;
      state.repoRequests = (state.repoRequests ?? []).filter((item) => item.id !== id);
      logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "repo_request_cancelled", detail: `Cancelled the request for ${found.repository}` });
      await saveState(state);
      return found;
    });
    if (!removed) {
      sendJson(res, { ok: false, code: "not_found", error: "No such request." }, 404);
      return;
    }
    sendJson(res, { ok: true });
  }),
);

repoRequestsRouter.get(
  "/api/admin/repo-requests",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const requests = (state.repoRequests ?? []).map((item) => {
      const account = state.users?.find((user) => user.id === item.accountId);
      return {
        ...requestView(item, state),
        accountId: item.accountId,
        account: account ? (account.email ? `${account.name} (${account.email})` : account.name) : "Removed account",
        building: repositoryAllowed(item.repository),
        takenBy: state.repoOwners?.[item.repository] && state.repoOwners[item.repository] !== item.accountId ? state.repoOwners[item.repository] : null,
        overLimit: overLimitOnApproval(state, item),
      };
    });
    sendJson(res, { ok: true, requests });
  }),
);

repoRequestsRouter.post(
  "/api/admin/repo-requests/:id",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const approve = (req.body as { approve?: unknown } | undefined)?.approve;
    if (typeof approve !== "boolean") {
      sendJson(res, { ok: false, code: "invalid", error: "Send { approve: true } or { approve: false }." }, 400);
      return;
    }
    const reason = approve ? undefined : cleanReason((req.body as { reason?: unknown }).reason);
    const id = String(req.params.id ?? "");
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = (state.repoRequests ?? []).find((item) => item.id === id);
      if (!found) return "not_found" as const;
      const owner = state.repoOwners?.[found.repository];
      if (approve && owner && owner !== found.accountId) return "taken" as const;
      if (approve && !state.users?.some((user) => user.id === found.accountId)) return "no_account" as const;
      const over = approve ? overLimitOnApproval(state, found) : null;
      if (over) return { over };
      state.repoRequests = (state.repoRequests ?? []).filter((item) => item.id !== id);
      if (approve) {
        state.repoOwners = { ...(state.repoOwners ?? {}), [found.repository]: found.accountId };
        logAccount(state, { accountId: found.accountId, actorId: null, kind: "repo_added", detail: `Mayfly connected ${found.repository}` });
      } else {
        logAccount(state, { accountId: found.accountId, actorId: null, kind: "repo_request_declined", detail: `Mayfly declined the request for ${found.repository}${reason ? `: ${reason}` : ""}` });
      }
      await saveState(state);
      return found;
    });
    if (result === "not_found") {
      sendJson(res, { ok: false, code: "not_found", error: "No such request (already handled?)." }, 404);
      return;
    }
    if (result === "taken") {
      sendJson(res, { ok: false, code: "taken", error: "That repository already belongs to another account. Move it in the form below first if it should change hands." }, 409);
      return;
    }
    if (result === "no_account") {
      sendJson(res, { ok: false, code: "no_account", error: "The account that asked no longer exists. Decline the request instead." }, 409);
      return;
    }
    if ("over" in result) {
      sendJson(res, { ok: false, code: "plan_limit", error: result.over }, 409);
      return;
    }
    console.log(`[repos] an admin ${approve ? "approved" : "declined"} ${result.repository} for account ${result.accountId}`);
    const building = repositoryAllowed(result.repository);
    const mail = await emailRepoAnswer((await loadState()).users, result, { repository: result.repository, approved: approve, building, ...(reason ? { reason } : {}) });
    sendJson(res, { ok: true, repository: result.repository, accountId: result.accountId, approved: approve, building, ...mail });
  }),
);

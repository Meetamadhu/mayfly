import { Router } from "express";
import { repoKey, reposOf } from "@/lib/ownership";
import { exclusive, loadState, saveState } from "@/lib/store";
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson, softJson } from "../lib/respond";

/**
 * Accounts for admins:
 *   GET /api/admin/accounts       every user with their repositories, and repositories nobody owns yet
 *   PUT /api/admin/repo-owners    { repository, userId | null } gives a repository to an account, or frees it
 */
export const accountsAdminRouter = Router();

accountsAdminRouter.get(
  "/api/admin/accounts",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const owners = state.repoOwners ?? {};
    const users = (state.users ?? []).map((user) => ({
      id: user.id,
      name: user.name,
      ...(user.email ? { email: user.email } : {}),
      ...(user.githubLogin ? { githubLogin: user.githubLogin } : {}),
      createdAt: user.createdAt,
      ...(user.lastSignInAt ? { lastSignInAt: user.lastSignInAt } : {}),
      repositories: [...reposOf(owners, user.id)].sort(),
    }));
    const known = new Set(state.environments.map((env) => repoKey(env.repository)));
    const pending = Object.entries(owners)
      .filter(([, owner]) => owner.startsWith("gh:"))
      .map(([repository, owner]) => ({ repository, githubId: Number(owner.slice(3)) }));
    const unowned = [...known].filter((repository) => !owners[repository]).sort();
    sendJson(res, { ok: true, users, pending, unowned });
  }),
);

accountsAdminRouter.put(
  "/api/admin/repo-owners",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { repository?: unknown; userId?: unknown };
    const repository = typeof body.repository === "string" ? repoKey(body.repository) : "";
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
      sendJson(res, { ok: false, code: "invalid", error: "Give the repository as owner/name." }, 400);
      return;
    }
    const userId = body.userId === null ? null : typeof body.userId === "string" && body.userId.trim() ? body.userId.trim() : undefined;
    if (userId === undefined) {
      sendJson(res, { ok: false, code: "invalid", error: "Give a userId, or null to free the repository." }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      if (userId && !state.users?.some((user) => user.id === userId)) return "no_user" as const;
      const owners = { ...(state.repoOwners ?? {}) };
      if (userId) owners[repository] = userId;
      else delete owners[repository];
      state.repoOwners = owners;
      await saveState(state);
      return "ok" as const;
    });
    if (result === "no_user") {
      sendJson(res, { ok: false, code: "not_found", error: "No account with that id." }, 404);
      return;
    }
    sendJson(res, { ok: true, repository, userId });
  }),
);

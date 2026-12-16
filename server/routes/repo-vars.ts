import express, { Router, type Request, type Response } from "express";
import { cookieFrom, USER_COOKIE, userIdFromSession, type User } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { logAccount } from "@/lib/account-log";
import { createLimiter } from "@/lib/contact";
import { repoKey } from "@/lib/ownership";
import { applyDatabaseUpdate, applyVarsUpdate, MAX_VALUE_CHARS, MAX_VARS, secretsKeyConfigured, settingsView, varsChangeSummary } from "@/lib/preview-settings";
import { availableKinds, MAX_SCRIPT_CHARS, sandboxProblem } from "@/lib/sandbox-db";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { accountIdOf, canManageTeam } from "@/lib/teams";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * Environment variables and secrets a client sets for their own repositories (owner and team admins only):
 *   GET /api/repos/:owner/:name/vars    names, "needed while building" and when each was saved. Never values.
 *   PUT /api/repos/:owner/:name/vars    { vars: [{ name, value?, build? }] } replaces the list. A variable sent
 *                                       without a value keeps its saved value; one left out is removed.
 *
 * Values are encrypted with MAYFLY_SECRETS_KEY before they're saved (see preview-settings.ts) and are only ever
 * decrypted to start that repository's previews. A repository that isn't the account's answers 404 either way, so
 * nobody learns whether another client has it. Changes are logged on the account by name only.
 */
export const repoVarsRouter = Router();

// Room for the most variables at the longest values (8 KB of text can be up to 32 KB as UTF-8).
const json = express.json({ limit: `${Math.ceil((MAX_VARS * (MAX_VALUE_CHARS * 4 + 200)) / 1024)}kb` });
const savesPerAccount = createLimiter(60, 60 * 60 * 1000);

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

function repositoryFrom(req: Request) {
  const value = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw) ?? "";
  const repository = repoKey(`${value(req.params.owner)}/${value(req.params.name)}`);
  return /^[\w.-]+\/[\w.-]+$/.test(repository) && repository.length <= 200 ? repository : null;
}

/** The signed-in owner or team admin, and the account's repository from the address; otherwise an answer is sent. */
async function allowed(req: Request, res: Response): Promise<{ user: User; state: State; accountId: string; repository: string } | null> {
  const id = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  const state = await loadState();
  const user = id ? state.users?.find((item) => item.id === id) : undefined;
  if (!user) {
    sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to manage your repositories." }, 401);
    return null;
  }
  if (req.method !== "GET" && !originMatchesHost(header(req))) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return null;
  }
  if (!canManageTeam(state.users, user.id)) {
    sendJson(res, { ok: false, code: "team_member", error: "Only your team owner and team admins can change these settings." }, 403);
    return null;
  }
  const accountId = accountIdOf(state.users, user.id);
  const repository = repositoryFrom(req);
  if (!repository || state.repoOwners?.[repository] !== accountId) {
    sendJson(res, { ok: false, code: "not_found", error: "That repository isn't connected to your account." }, 404);
    return null;
  }
  return { user, state, accountId, repository };
}

function view(state: State, repository: string) {
  const settings = state.previewSettings?.[repository];
  const shown = settingsView(repository, settings);
  return {
    ok: true,
    repository,
    keyConfigured: secretsKeyConfigured(),
    vars: shown.vars,
    // Set by the sandbox database, so it can't be a variable too.
    reserved: settings?.database?.envName ?? null,
    maxVars: MAX_VARS,
  };
}

repoVarsRouter.get(
  "/api/repos/:owner/:name/vars",
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    sendJson(res, view(who.state, who.repository));
  }),
);

repoVarsRouter.put(
  "/api/repos/:owner/:name/vars",
  (req, res, next) =>
    json(req, res, (err?: unknown) => {
      if (err) {
        sendJson(res, { ok: false, code: "invalid", error: "Send the variables as JSON." }, 400);
        return;
      }
      next();
    }),
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    if (!savesPerAccount(who.accountId)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many saves just now. Try again later." }, 429);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      // Checked again inside the lock: the repository could have moved to another account since.
      if (state.repoOwners?.[who.repository] !== who.accountId) return { ok: false as const, status: 404, error: "That repository isn't connected to your account." };
      const before = state.previewSettings?.[who.repository];
      const applied = applyVarsUpdate(req.body, before);
      if (!applied.ok) return { ok: false as const, status: 400, error: applied.error };
      const summary = varsChangeSummary(before?.vars, applied.settings.vars);
      if (!summary) return { ok: true as const, state };
      state.previewSettings = { ...(state.previewSettings ?? {}), [who.repository]: applied.settings };
      logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "vars_changed", detail: `${who.repository}: ${summary}` });
      await saveState(state);
      // Names only: values never reach the server log.
      console.log(`[vars] account ${who.accountId} changed variables for ${who.repository}: ${summary}`);
      return { ok: true as const, state };
    });
    if (!result.ok) {
      sendJson(res, { ok: false, code: result.status === 404 ? "not_found" : "invalid", error: result.error }, result.status);
      return;
    }
    sendJson(res, view(result.state, who.repository));
  }),
);

/**
 * The database each preview of a client's repository gets (owner and team admins only, like variables):
 *   GET /api/repos/:owner/:name/database    { database, available, maxScriptChars }
 *   PUT /api/repos/:owner/:name/database    { database: { kind, envName?, seed: "empty" | "script", script? } | null }
 * Each preview then gets its own fresh database and login, seeded with the test data, removed with the preview.
 * Clients can't name a template database: that would copy whatever database on the shared server they named.
 */
function databaseView(state: State, repository: string) {
  const settings = state.previewSettings?.[repository];
  const database = settings?.database ?? null;
  return {
    ok: true,
    repository,
    database,
    available: availableKinds(),
    problem: database ? sandboxProblem(database.kind) : null,
    maxScriptChars: MAX_SCRIPT_CHARS,
  };
}

// The longest script, as UTF-8, with room for the rest.
const databaseJson = express.json({ limit: `${Math.ceil((MAX_SCRIPT_CHARS * 4 + 4096) / 1024)}kb` });

repoVarsRouter.get(
  "/api/repos/:owner/:name/database",
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    sendJson(res, databaseView(who.state, who.repository));
  }),
);

repoVarsRouter.put(
  "/api/repos/:owner/:name/database",
  (req, res, next) =>
    databaseJson(req, res, (err?: unknown) => {
      if (err) {
        sendJson(res, { ok: false, code: "invalid", error: "Send the database settings as JSON (256 KB of test data at most)." }, 400);
        return;
      }
      next();
    }),
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    if (!savesPerAccount(who.accountId)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many saves just now. Try again later." }, 429);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.repoOwners?.[who.repository] !== who.accountId) return { ok: false as const, status: 404, error: "That repository isn't connected to your account." };
      const applied = applyDatabaseUpdate(req.body, state.previewSettings?.[who.repository]);
      if (!applied.ok) return { ok: false as const, status: 400, error: applied.error };
      if (!applied.summary) return { ok: true as const, state };
      state.previewSettings = { ...(state.previewSettings ?? {}), [who.repository]: applied.settings };
      logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "database_changed", detail: `${who.repository}: ${applied.summary}` });
      await saveState(state);
      console.log(`[database] account ${who.accountId} ${applied.summary} for ${who.repository}`);
      return { ok: true as const, state };
    });
    if (!result.ok) {
      sendJson(res, { ok: false, code: result.status === 404 ? "not_found" : "invalid", error: result.error }, result.status);
      return;
    }
    sendJson(res, databaseView(result.state, who.repository));
  }),
);

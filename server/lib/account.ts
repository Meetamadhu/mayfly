import type { Request, Response } from "express";
import { cookieFrom, USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { checkAdmin, originMatchesHost } from "@/lib/admin";
import type { LedgerId } from "@/lib/ledger";
import { loadState } from "@/lib/store";
import { accountIdOf } from "@/lib/teams";
import { sendJson } from "./respond";

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

/**
 * Whose plan and credit a billing request is about: a signed-in user's own account, or, for an admin without a
 * user session, the server's ledger (null). Sends 401 (or 403 for a cross-site change) and returns undefined when
 * neither applies. A user's changes must come from this site (Origin matches Host), like an admin's.
 * A team member doesn't handle billing: their team owner does, so members get 403 (code "team_member").
 */
export async function ledgerForRequest(req: Request, res: Response): Promise<{ id: LedgerId; admin: boolean } | undefined> {
  const admin = checkAdmin({ method: req.method, header: header(req) }) === null;
  const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  if (userId) {
    const state = await loadState();
    if (state.users?.some((user) => user.id === userId)) {
      if (req.method !== "GET" && req.method !== "HEAD" && !originMatchesHost(header(req))) {
        sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
        return undefined;
      }
      if (accountIdOf(state.users, userId) !== userId) {
        const owner = state.users.find((user) => user.id === accountIdOf(state.users, userId));
        sendJson(
          res,
          { ok: false, code: "team_member", owner: owner?.name ?? null, error: `Your team owner${owner ? `, ${owner.name},` : ""} handles the plan, credit and payments.` },
          403,
        );
        return undefined;
      }
      return { id: userId, admin };
    }
  }
  if (admin) return { id: null, admin: true };
  sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your plan and credit." }, 401);
  return undefined;
}

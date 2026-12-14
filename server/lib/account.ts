import type { Request, Response } from "express";
import { cookieFrom, USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { checkAdmin, originMatchesHost } from "@/lib/admin";
import type { LedgerId } from "@/lib/ledger";
import { loadState } from "@/lib/store";
import { accountIdOf, teamRoleOf } from "@/lib/teams";
import { sendJson } from "./respond";

/** True when the request comes from the signed-in Mayfly admin (token header or admin session cookie). */
export function isAdminRequest(req: Request): boolean {
  return checkAdmin({ method: req.method, header: header(req) }) === null;
}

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
 * With `teamAdmins`, a team admin (a member the owner made an admin) is let through to the owner's ledger, so they
 * can see credit and add it; `teamAdmin` is then true in the result.
 */
export async function ledgerForRequest(
  req: Request,
  res: Response,
  options: { teamAdmins?: boolean } = {},
): Promise<{ id: LedgerId; admin: boolean; teamAdmin?: boolean; userId?: string } | undefined> {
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
        if (options.teamAdmins && teamRoleOf(state.users, userId) === "admin") return { id: accountIdOf(state.users, userId), admin, teamAdmin: true, userId };
        const owner = state.users.find((user) => user.id === accountIdOf(state.users, userId));
        sendJson(
          res,
          { ok: false, code: "team_member", owner: owner?.name ?? null, error: `Your team owner${owner ? `, ${owner.name},` : ""} handles the plan, credit and payments.` },
          403,
        );
        return undefined;
      }
      return { id: userId, admin, userId };
    }
  }
  if (admin) return { id: null, admin: true };
  sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your plan and credit." }, 401);
  return undefined;
}

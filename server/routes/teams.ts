import express, { Router, type Request, type Response } from "express";
import {
  cleanEmail,
  cleanName,
  cookieFrom,
  hashPassword,
  issueUserSession,
  passwordProblem,
  publicUser,
  USER_COOKIE,
  USER_SESSION_SECONDS,
  userCookie,
  userIdFromSession,
  type User,
} from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { ledgerOf } from "@/lib/ledger";
import { reposOf } from "@/lib/ownership";
import { getConfig } from "@/lib/config";
import { createLimiter } from "@/lib/contact";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { accountIdOf, canManageTeam, findTeamInvite, inviteId, newTeamInvite, teamMembers, teamRoleOf, withoutTeam } from "@/lib/teams";
import { accountLogFor, logAccount } from "@/lib/account-log";
import { asyncHandler, sendJson } from "../lib/respond";
import { sendCreatedEmail } from "../lib/created-email";
import { flagNewAccount } from "../lib/signup-flag";
import { randomUUID } from "node:crypto";

/**
 * Teams (a client invites their team members):
 *   GET    /api/team                          your team: owner, members, pending invites (owner and team admins)
 *   POST   /api/team/invites                  { email } owner or team admin makes an invite link to send
 *   DELETE /api/team/invites/:id              owner or team admin cancels an invite
 *   DELETE /api/team/members/:id              owner removes a member
 *   POST   /api/team/members/:id/role         { role: "admin" | "member" } owner makes a member an admin, or not
 *   GET    /api/team/activity                 who invited whom, changed roles, added credit or changed the plan
 *
 * Team admins can also add credit for the team on Billing (see ledgerForRequest); only the owner changes the plan.
 *   POST   /api/team/leave                    a member leaves
 *   GET    /api/team/join/:token              what an invite link is for (no sign-in needed)
 *   POST   /api/team/join/:token              { name, password } joins as a new account, or joins as the signed-in user
 */
export const teamsRouter = Router();

const json = express.json({ limit: "4kb" });
const invitesPerOwner = createLimiter(50, 60 * 60 * 1000);
const joinsPerSender = createLimiter(20, 60 * 60 * 1000);

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

/** The signed-in user (with the state it came from), or a 401. Changes must come from this site. */
async function signedIn(req: Request, res: Response): Promise<{ user: User; state: State } | null> {
  const id = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  const state = await loadState();
  const user = id ? state.users?.find((item) => item.id === id) : undefined;
  if (!user) {
    sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to manage your team." }, 401);
    return null;
  }
  if (req.method !== "GET" && !originMatchesHost(header(req))) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return null;
  }
  return { user, state };
}

function person(user: User) {
  return {
    id: user.id,
    ...publicUser(user),
    joinedAt: user.createdAt,
    ...(user.lastSignInAt ? { lastSignInAt: user.lastSignInAt } : {}),
    ...(user.teamOwnerId ? { role: user.teamRole === "admin" ? ("admin" as const) : ("member" as const) } : {}),
  };
}

function inviteLink(token: string) {
  return `${getConfig().previewBaseUrl.replace(/\/$/, "")}/join?token=${encodeURIComponent(token)}`;
}

function withJson(req: Request, res: Response, next: () => void) {
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 400);
      return;
    }
    next();
  });
}

/** Someone can join a team only while their own account is empty: no repositories, members, credit or payments. */
function canJoin(state: State, user: User) {
  if (user.teamOwnerId) return false;
  if (teamMembers(state.users, user.id).length > 0) return false;
  if (reposOf(state.repoOwners, user.id).size > 0) return false;
  const ledger = ledgerOf(state, user.id);
  const billing = ledger.billing;
  return !billing || (billing.credited === 0 && billing.spent === 0 && billing.orders.length === 0);
}

teamsRouter.get(
  "/api/team",
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    const { user, state } = found;
    const ownerId = accountIdOf(state.users, user.id);
    const owner = state.users?.find((item) => item.id === ownerId) ?? user;
    const members = teamMembers(state.users, ownerId).map(person);
    const role = teamRoleOf(state.users, user.id);
    const invites = role !== "member"
      ? (state.teamInvites ?? [])
          .filter((invite) => invite.ownerId === ownerId)
          .map((invite) => ({ id: inviteId(invite), email: invite.email, createdAt: invite.createdAt, expiresAt: invite.expiresAt }))
      : [];
    sendJson(res, { ok: true, role, you: user.id, owner: person(owner), members, invites });
  }),
);

teamsRouter.get(
  "/api/team/activity",
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    const { user, state } = found;
    if (teamRoleOf(state.users, user.id) === "member") {
      sendJson(res, { ok: false, code: "not_owner", error: "Only the team owner and team admins can see the team's activity." }, 403);
      return;
    }
    const entries = accountLogFor(state, accountIdOf(state.users, user.id)).map((entry) => ({
      at: entry.at,
      kind: entry.kind,
      detail: entry.detail,
      by: entry.actorId ? (entry.actorName ?? "Someone") : "Mayfly",
    }));
    sendJson(res, { ok: true, entries });
  }),
);

teamsRouter.post(
  "/api/team/invites",
  withJson,
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    const { user } = found;
    const email = cleanEmail((req.body as { email?: unknown } | undefined)?.email);
    if (!email) {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "Enter a valid email address." }, 400);
      return;
    }
    if (!invitesPerOwner(user.id)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many invites just now. Try again later." }, 429);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const me = state.users?.find((item) => item.id === user.id);
      if (!me) return { code: "unauthorized" as const };
      if (!canManageTeam(state.users, me.id)) return { code: "not_owner" as const };
      const ownerId = accountIdOf(state.users, me.id);
      const owner = state.users?.find((item) => item.id === ownerId);
      if (me.email === email || owner?.email === email) return { code: "self" as const };
      const existing = state.users?.find((item) => item.email === email);
      if (existing && existing.teamOwnerId === ownerId) return { code: "member" as const };
      const { token, invite } = newTeamInvite(ownerId, email);
      // One live invite per address per team: a new one replaces the old.
      state.teamInvites = [...(state.teamInvites ?? []).filter((item) => !(item.ownerId === ownerId && item.email === email)), invite];
      logAccount(state, { accountId: ownerId, actorId: me.id, kind: "invite_made", detail: `Invited ${email}` });
      await saveState(state);
      return { code: "ok" as const, token, invite };
    });
    if (result.code === "not_owner") {
      sendJson(res, { ok: false, code: "not_owner", error: "Only the team owner and team admins can invite people." }, 403);
      return;
    }
    if (result.code === "self") {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "That person already owns or is on this team." }, 400);
      return;
    }
    if (result.code === "member") {
      sendJson(res, { ok: false, code: "exists", field: "email", error: "That person is already on your team." }, 409);
      return;
    }
    if (result.code !== "ok") {
      sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to manage your team." }, 401);
      return;
    }
    sendJson(
      res,
      { ok: true, invite: { id: inviteId(result.invite), email: result.invite.email, expiresAt: result.invite.expiresAt }, link: inviteLink(result.token) },
      201,
    );
  }),
);

teamsRouter.delete(
  "/api/team/invites/:id",
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    const id = String(req.params.id ?? "");
    const removed = await exclusive(async () => {
      const state = await loadState();
      const me = state.users?.find((item) => item.id === found.user.id);
      if (!me || !canManageTeam(state.users, me.id)) return false;
      const ownerId = accountIdOf(state.users, me.id);
      const before = state.teamInvites ?? [];
      const after = before.filter((invite) => !(invite.ownerId === ownerId && inviteId(invite) === id));
      if (after.length === before.length) return false;
      const gone = before.find((invite) => invite.ownerId === ownerId && inviteId(invite) === id);
      state.teamInvites = after;
      logAccount(state, { accountId: ownerId, actorId: me.id, kind: "invite_cancelled", detail: `Cancelled the invite for ${gone?.email ?? "someone"}` });
      await saveState(state);
      return true;
    });
    if (!removed) {
      sendJson(res, { ok: false, code: "not_found", error: "No such invite." }, 404);
      return;
    }
    sendJson(res, { ok: true });
  }),
);

teamsRouter.delete(
  "/api/team/members/:id",
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    const memberId = String(req.params.id ?? "");
    const removed = await exclusive(async () => {
      const state = await loadState();
      const member = state.users?.find((item) => item.id === memberId && item.teamOwnerId === found.user.id);
      if (!member) return false;
      state.users = (state.users ?? []).map((item) => {
        return item.id === memberId ? withoutTeam(item) : item;
      });
      logAccount(state, { accountId: found.user.id, actorId: found.user.id, kind: "member_removed", detail: `Removed ${member.name || member.email}` });
      await saveState(state);
      return true;
    });
    if (!removed) {
      sendJson(res, { ok: false, code: "not_found", error: "That person isn't on your team." }, 404);
      return;
    }
    sendJson(res, { ok: true });
  }),
);

teamsRouter.post(
  "/api/team/members/:id/role",
  withJson,
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    const role = (req.body as { role?: unknown } | undefined)?.role;
    if (role !== "admin" && role !== "member") {
      sendJson(res, { ok: false, code: "invalid", error: "Pick a role: admin or member." }, 400);
      return;
    }
    const memberId = String(req.params.id ?? "");
    const result = await exclusive(async () => {
      const state = await loadState();
      if (teamRoleOf(state.users, found.user.id) !== "owner") return "not_owner" as const;
      const member = state.users?.find((item) => item.id === memberId && item.teamOwnerId === found.user.id);
      if (!member) return "not_found" as const;
      state.users = (state.users ?? []).map((item) => {
        if (item.id !== memberId) return item;
        const next = { ...item };
        if (role === "admin") next.teamRole = "admin";
        else delete next.teamRole;
        return next;
      });
      if ((member.teamRole === "admin" ? "admin" : "member") !== role) {
        const who = member.name || member.email;
        logAccount(state, { accountId: found.user.id, actorId: found.user.id, kind: "role_changed", detail: role === "admin" ? `Made ${who} a team admin` : `Made ${who} a member` });
      }
      await saveState(state);
      return "ok" as const;
    });
    if (result === "not_owner") {
      sendJson(res, { ok: false, code: "not_owner", error: "Only the team owner can change roles." }, 403);
      return;
    }
    if (result === "not_found") {
      sendJson(res, { ok: false, code: "not_found", error: "That person isn't on your team." }, 404);
      return;
    }
    sendJson(res, { ok: true, role });
  }),
);

teamsRouter.post(
  "/api/team/leave",
  asyncHandler(async (req, res) => {
    const found = await signedIn(req, res);
    if (!found) return;
    if (!found.user.teamOwnerId) {
      sendJson(res, { ok: false, code: "not_member", error: "You aren't on anyone else's team." }, 400);
      return;
    }
    await exclusive(async () => {
      const state = await loadState();
      const ownerId = state.users?.find((item) => item.id === found.user.id)?.teamOwnerId;
      if (ownerId) logAccount(state, { accountId: ownerId, actorId: found.user.id, kind: "member_left", detail: `${found.user.name || found.user.email} left the team` });
      state.users = (state.users ?? []).map((item) => {
        return item.id === found.user.id ? withoutTeam(item) : item;
      });
      await saveState(state);
    });
    sendJson(res, { ok: true });
  }),
);

teamsRouter.get(
  "/api/team/join/:token",
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const invite = findTeamInvite(state.teamInvites, req.params.token);
    const owner = invite ? state.users?.find((item) => item.id === invite.ownerId) : undefined;
    if (!invite || !owner) {
      sendJson(res, { ok: false, code: "not_found", error: "This invite link has expired or was already used. Ask for a new one." }, 404);
      return;
    }
    const meId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    const me = meId ? state.users?.find((item) => item.id === meId) : undefined;
    const hasAccount = Boolean(state.users?.some((item) => item.email === invite.email));
    sendJson(res, {
      ok: true,
      email: invite.email,
      owner: { name: owner.name },
      hasAccount,
      ...(me ? { signedInAs: publicUser(me), canJoin: me.id !== owner.id && canJoin(state, me) } : {}),
    });
  }),
);

teamsRouter.post(
  "/api/team/join/:token",
  withJson,
  asyncHandler(async (req, res) => {
    if (!originMatchesHost(header(req))) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    if (!joinsPerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Try again later." }, 429);
      return;
    }
    const body = (req.body ?? {}) as { name?: unknown; password?: unknown };
    const meId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    const token = String(req.params.token ?? "");
    const result = await exclusive(async () => {
      const state = await loadState();
      const invite = findTeamInvite(state.teamInvites, token);
      const owner = invite ? state.users?.find((item) => item.id === invite.ownerId && !item.teamOwnerId) : undefined;
      if (!invite || !owner) return { code: "not_found" as const };
      const me = meId ? state.users?.find((item) => item.id === meId) : undefined;
      let joined: User;
      if (me) {
        // Joining with the account you're signed in to.
        if (me.id === owner.id) return { code: "self" as const };
        if (!canJoin(state, me)) return { code: "busy" as const };
        joined = { ...me, teamOwnerId: owner.id };
        state.users = (state.users ?? []).map((item) => (item.id === me.id ? joined : item));
      } else {
        // A new account for the invited email, with a password.
        if (state.users?.some((item) => item.email === invite.email)) return { code: "has_account" as const };
        const problem = passwordProblem(body.password);
        if (problem) return { code: "password" as const, problem };
        const now = new Date().toISOString();
        joined = {
          id: randomUUID(),
          name: cleanName(body.name) ?? invite.email.split("@")[0],
          email: invite.email,
          createdAt: now,
          lastSignInAt: now,
          passwordHash: hashPassword(String(body.password)),
          teamOwnerId: owner.id,
        };
        state.users = [...(state.users ?? []), joined];
      }
      state.teamInvites = (state.teamInvites ?? []).filter((item) => item.hash !== invite.hash);
      logAccount(state, { accountId: owner.id, actorId: joined.id, kind: "member_joined", detail: `${joined.name || joined.email} joined the team` });
      await saveState(state);
      return { code: "ok" as const, user: joined, owner, created: !me };
    });
    switch (result.code) {
      case "not_found":
        sendJson(res, { ok: false, code: "not_found", error: "This invite link has expired or was already used. Ask for a new one." }, 404);
        return;
      case "self":
        sendJson(res, { ok: false, code: "invalid", error: "This is your own team." }, 400);
        return;
      case "busy":
        sendJson(
          res,
          { ok: false, code: "busy", error: "This account already has its own repositories, team or credit, so it can't join another team. Sign out and join with a new account." },
          409,
        );
        return;
      case "has_account":
        sendJson(res, { ok: false, code: "has_account", error: "This email already has a Mayfly account. Sign in first, then open the invite link again." }, 409);
        return;
      case "password":
        sendJson(res, { ok: false, code: "invalid", field: "password", error: result.problem }, 400);
        return;
    }
    console.log(`[teams] ${result.user.id} joined ${result.owner.id}'s team`);
    if (result.created) {
      // Same as password sign-up: a new account signs in itself.
      flagNewAccount(res, "invite");
      const mailed = sendCreatedEmail({ email: result.user.email, invited: true });
      sendJson(res, { ok: true, created: true, owner: { name: result.owner.name }, next: "/board", ...(mailed ? { mailed } : {}) });
      return;
    }
    const session = issueUserSession(result.user.id);
    if (session) res.set("Set-Cookie", userCookie(session, USER_SESSION_SECONDS));
    sendJson(res, { ok: true, owner: { name: result.owner.name }, next: "/board" });
  }),
);

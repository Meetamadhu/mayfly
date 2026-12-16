import express, { Router, type Request, type RequestHandler } from "express";
import {
  cookieFrom,
  isPaused,
  issueUserSession,
  publicUser,
  safeNext,
  TWO_STEP_COOKIE,
  twoStepCookie,
  userCookie,
  userIdFromTwoStepToken,
  USER_SESSION_SECONDS,
  withNewSessionVersion,
  type User,
} from "@/lib/accounts";
import { accountIdOf } from "@/lib/teams";
import { createLimiter } from "@/lib/contact";
import { logAccount } from "@/lib/account-log";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { groupedSecret, hashRecoveryCode, matchCode, matchRecoveryCode, needsSealing, newRecoveryCodes, newSecret, openSecret, otpauthUrl, PENDING_MS, sealSecret } from "@/lib/two-step";
import { asyncHandler, sendJson } from "../lib/respond";
import { currentUser } from "./auth";

/**
 * Two-step sign-in for clients (optional, per person). With it on, every way of signing in (password, email link,
 * GitHub, reset link) stops half-way and asks for a 6-digit code from an authenticator app, or one of ten one-time
 * recovery codes. The Mayfly admin can turn it off for someone who lost their phone (Admin → Accounts).
 *
 *   GET    /api/auth/two-step               { enabled, enabledAt?, recoveryLeft? } for the signed-in person
 *   POST   /api/auth/two-step/setup         a new secret for the app (not used until a code confirms it)
 *   POST   /api/auth/two-step/confirm       { code }: turns it on; answers with the recovery codes, shown once
 *   POST   /api/auth/two-step/recovery      { code }: ten new recovery codes (the old ones stop working)
 *   DELETE /api/auth/two-step               { code }: turns it off (a code from the app or a recovery code)
 *   POST   /api/auth/two-step/verify        { code, next? }: the second step of signing in
 */
export const userTwoStepRouter = Router();

const json = express.json({ limit: "4kb" });
const withJson: RequestHandler = (req, res, next) => {
  if (!req.is("application/json")) {
    sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 415);
    return;
  }
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 400);
      return;
    }
    next();
  });
};

/** Wrong codes: 5 per account in 10 minutes locks that account's codes for the rest of the 10 minutes. */
const WRONG_LIMIT = 5;
const WRONG_WINDOW_MS = 10 * 60 * 1000;
const wrongCodes = new Map<string, number[]>();
/** And 30 tries per sender in 10 minutes, across accounts. */
const perSender = createLimiter(30, 10 * 60 * 1000);

function locked(userId: string, now = Date.now()) {
  const recent = (wrongCodes.get(userId) ?? []).filter((at) => now - at < WRONG_WINDOW_MS);
  if (recent.length) wrongCodes.set(userId, recent);
  else wrongCodes.delete(userId);
  return recent.length >= WRONG_LIMIT;
}

async function noteWrong(userId: string) {
  wrongCodes.set(userId, [...(wrongCodes.get(userId) ?? []), Date.now()]);
  await new Promise((resolve) => setTimeout(resolve, 500));
}

function codeOf(req: Request) {
  return req.body && typeof req.body === "object" ? (req.body as { code?: unknown }).code : undefined;
}

function replaceUser(state: State, user: User) {
  state.users = (state.users ?? []).map((item) => (item.id === user.id ? user : item));
}

/**
 * Checks a code for this account: a code from the app (each time step once) or an unused recovery code (used up).
 * Returns the updated user to save, or null when the code is wrong.
 */
function acceptCode(user: User, raw: unknown): { user: User; recovery: boolean } | null {
  const twoStep = user.twoStep;
  if (!twoStep) return null;
  const step = matchCode(openSecret(twoStep.secret), raw, twoStep.lastStep);
  // A secret saved in plain text (no MAYFLY_SECRETS_KEY back then) is sealed now that it's read.
  const secret = needsSealing(twoStep.secret) ? sealSecret(twoStep.secret) : twoStep.secret;
  if (step !== null) return { user: { ...user, twoStep: { ...twoStep, secret, lastStep: step } }, recovery: false };
  const index = matchRecoveryCode(twoStep.recovery, raw);
  if (index < 0) return null;
  return { user: { ...user, twoStep: { ...twoStep, recovery: twoStep.recovery.filter((_, i) => i !== index) } }, recovery: true };
}

const LOCKED = { ok: false, code: "two_step_locked", error: "Too many wrong codes. Wait 10 minutes and try again." };
const WRONG = { ok: false, code: "two_step_wrong", error: "That code didn't work. Codes change every 30 seconds; use the newest one, or a recovery code." };

/** The signed-in person, refused when this is a half-way sign-in or nobody is signed in. */
async function signedIn(req: Request, res: express.Response) {
  const user = await currentUser(req);
  if (!user) sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
  return user;
}

/** Signs this browser in again after its account's other sign-ins were ended. */
function renewSession(res: express.Response, userId: string) {
  const session = issueUserSession(userId);
  if (session) res.append("Set-Cookie", userCookie(session, USER_SESSION_SECONDS));
}

userTwoStepRouter.get(
  "/api/auth/two-step",
  asyncHandler(async (req, res) => {
    const user = await signedIn(req, res);
    if (!user) return;
    sendJson(res, {
      ok: true,
      enabled: Boolean(user.twoStep),
      ...(user.twoStep ? { enabledAt: user.twoStep.enabledAt, recoveryLeft: user.twoStep.recovery.length } : {}),
    });
  }),
);

userTwoStepRouter.post(
  "/api/auth/two-step/setup",
  asyncHandler(async (req, res) => {
    const user = await signedIn(req, res);
    if (!user) return;
    const secret = newSecret();
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === user.id);
      if (!found) return "gone" as const;
      if (found.twoStep) return "already_on" as const;
      // Sealed with MAYFLY_SECRETS_KEY when the server has it, like the admin's (see sealSecret).
      replaceUser(state, { ...found, twoStepPending: { secret: sealSecret(secret), at: new Date().toISOString() } });
      await saveState(state);
      return "ok" as const;
    });
    if (result === "gone") {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    if (result === "already_on") {
      sendJson(res, { ok: false, code: "already_on", error: "Two-step sign-in is already on." }, 409);
      return;
    }
    const host = (req.headers.host ?? "mayfly").split(":")[0];
    sendJson(res, { ok: true, secret: groupedSecret(secret), otpauth: otpauthUrl(secret, host, user.email ?? user.githubLogin ?? user.name) });
  }),
);

userTwoStepRouter.post(
  "/api/auth/two-step/confirm",
  withJson,
  asyncHandler(async (req, res) => {
    const user = await signedIn(req, res);
    if (!user) return;
    if (locked(user.id)) {
      sendJson(res, LOCKED, 429);
      return;
    }
    const codes = newRecoveryCodes();
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === user.id);
      if (!found) return "gone" as const;
      if (found.twoStep) return "already_on" as const;
      const pending = found.twoStepPending;
      if (!pending || Date.now() - Date.parse(pending.at) > PENDING_MS) return "no_setup" as const;
      const pendingSecret = openSecret(pending.secret);
      const step = matchCode(pendingSecret, codeOf(req));
      if (step === null || !pendingSecret) return "wrong" as const;
      const { twoStepPending: _pending, ...rest } = found;
      // Sign-ins made without a code end now (this browser is signed in again below).
      const updated = withNewSessionVersion({
        ...rest,
        twoStep: { secret: sealSecret(pendingSecret), enabledAt: new Date().toISOString(), lastStep: step, recovery: codes.map(hashRecoveryCode) },
      } as User);
      replaceUser(state, updated);
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "two_step_on", detail: `${found.name} turned on two-step sign-in` });
      await saveState(state);
      return "on" as const;
    });
    if (result === "on") {
      renewSession(res, user.id);
      sendJson(res, { ok: true, enabled: true, recoveryCodes: codes });
    } else if (result === "gone") sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
    else if (result === "already_on") sendJson(res, { ok: false, code: result, error: "Two-step sign-in is already on." }, 409);
    else if (result === "no_setup") sendJson(res, { ok: false, code: result, error: "Start the setup again (it expires after 15 minutes)." }, 409);
    else {
      await noteWrong(user.id);
      sendJson(res, { ok: false, code: "two_step_wrong", error: "That code didn't work. Check the app shows Mayfly and use the newest code." }, 400);
    }
  }),
);

/** New recovery codes (needs a current code, so a borrowed signed-in browser can't read them). */
userTwoStepRouter.post(
  "/api/auth/two-step/recovery",
  withJson,
  asyncHandler(async (req, res) => {
    const user = await signedIn(req, res);
    if (!user) return;
    if (locked(user.id)) {
      sendJson(res, LOCKED, 429);
      return;
    }
    const codes = newRecoveryCodes();
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === user.id);
      if (!found?.twoStep) return "off" as const;
      const accepted = acceptCode(found, codeOf(req));
      if (!accepted?.user.twoStep) return "wrong" as const;
      replaceUser(state, { ...accepted.user, twoStep: { ...accepted.user.twoStep, recovery: codes.map(hashRecoveryCode) } });
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "two_step_codes", detail: `${found.name} made new two-step recovery codes` });
      await saveState(state);
      return "ok" as const;
    });
    if (result === "ok") sendJson(res, { ok: true, recoveryCodes: codes });
    else if (result === "off") sendJson(res, { ok: false, code: "off", error: "Two-step sign-in is off." }, 409);
    else {
      await noteWrong(user.id);
      sendJson(res, WRONG, 400);
    }
  }),
);

userTwoStepRouter.delete(
  "/api/auth/two-step",
  withJson,
  asyncHandler(async (req, res) => {
    const user = await signedIn(req, res);
    if (!user) return;
    if (locked(user.id)) {
      sendJson(res, LOCKED, 429);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === user.id);
      if (!found?.twoStep) return "off" as const;
      if (!acceptCode(found, codeOf(req))) return "wrong" as const;
      const { twoStep: _twoStep, twoStepPending: _pending, ...rest } = found;
      replaceUser(state, withNewSessionVersion(rest as User));
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "two_step_off", detail: `${found.name} turned off two-step sign-in` });
      await saveState(state);
      return "turned_off" as const;
    });
    if (result === "wrong") {
      await noteWrong(user.id);
      sendJson(res, WRONG, 400);
      return;
    }
    if (result === "turned_off") renewSession(res, user.id);
    sendJson(res, { ok: true, enabled: false });
  }),
);

/** The second step of signing in: the half-way cookie from the first step, and a code. */
userTwoStepRouter.post(
  "/api/auth/two-step/verify",
  withJson,
  asyncHandler(async (req, res) => {
    const userId = userIdFromTwoStepToken(cookieFrom(req.headers.cookie, TWO_STEP_COOKIE));
    const next = safeNext(req.body && typeof req.body === "object" ? (req.body as { next?: unknown }).next : undefined);
    if (!userId) {
      sendJson(res, { ok: false, code: "expired", error: "This sign-in took too long or was cancelled. Sign in again.", next: `/signin?next=${encodeURIComponent(next)}` }, 401);
      return;
    }
    if (!perSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    if (locked(userId)) {
      sendJson(res, LOCKED, 429);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === userId);
      if (!found) return { code: "expired" as const };
      if (isPaused(state.users, found.id)) return { code: "paused" as const };
      // Two-step turned off in the meantime (by the admin, say): the first step already checked out.
      if (!found.twoStep) return { code: "ok" as const, user: found, recovery: false };
      const accepted = acceptCode(found, codeOf(req));
      if (!accepted) return { code: "wrong" as const };
      const updated = { ...accepted.user, lastSignInAt: new Date().toISOString() };
      replaceUser(state, updated);
      if (accepted.recovery) {
        logAccount(state, {
          accountId: accountIdOf(state.users, found.id),
          actorId: found.id,
          kind: "two_step_recovery_used",
          detail: `${found.name} signed in with a recovery code (${updated.twoStep?.recovery.length ?? 0} left)`,
        });
      }
      await saveState(state);
      return { code: "ok" as const, user: updated, recovery: accepted.recovery };
    });
    if (result.code === "expired") {
      sendJson(res, { ok: false, code: "expired", error: "This sign-in took too long or was cancelled. Sign in again.", next: `/signin?next=${encodeURIComponent(next)}` }, 401);
      return;
    }
    if (result.code === "paused") {
      res.append("Set-Cookie", twoStepCookie("", 0));
      sendJson(res, { ok: false, code: "paused", error: "This account is paused. Contact us to turn it back on." }, 403);
      return;
    }
    if (result.code === "wrong") {
      await noteWrong(userId);
      sendJson(res, WRONG, 401);
      return;
    }
    const session = issueUserSession(result.user.id);
    if (!session) {
      sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
      return;
    }
    wrongCodes.delete(result.user.id);
    res.append("Set-Cookie", twoStepCookie("", 0));
    res.append("Set-Cookie", userCookie(session, USER_SESSION_SECONDS));
    sendJson(res, {
      ok: true,
      next,
      user: publicUser(result.user),
      ...(result.recovery ? { recoveryLeft: result.user.twoStep?.recovery.length ?? 0 } : {}),
    });
  }),
);

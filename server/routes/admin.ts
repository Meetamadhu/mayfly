import { Router } from "express";
import { checkAdmin, delayWrongSignIn, newAdminSession, nextAdminSessionVersion, sessionCookie, SESSION_MAX_AGE, signIn } from "@/lib/admin";
import { exclusive, loadState, saveState } from "@/lib/store";
import { groupedSecret, matchCode, needsSealing, newSecret, openSecret, otpauthUrl, PENDING_MS, sealSecret, twoStepSwitchedOff } from "@/lib/two-step";
import { requireAdmin } from "../middleware/require-admin";
import { createFailureCounter } from "@/lib/contact";
import { asyncHandler, sendJson, softJson } from "../lib/respond";
import { viewAsCookie, viewingAs } from "../middleware/view-as";

/** Wrong two-step codes (after a right token): 5 in 10 minutes locks code sign-in for 10 minutes. */
const WRONG_CODE_LIMIT = 5;
const WRONG_CODE_WINDOW_MS = 10 * 60 * 1000;
let wrongCodes: number[] = [];

function codeLocked(now = Date.now()) {
  wrongCodes = wrongCodes.filter((at) => now - at < WRONG_CODE_WINDOW_MS);
  return wrongCodes.length >= WRONG_CODE_LIMIT;
}

/** Checks a two-step code against the saved secret and remembers its time step so it can't be used again. */
async function acceptCode(code: unknown): Promise<boolean> {
  return exclusive(async () => {
    const state = await loadState();
    const twoStep = state.adminTwoStep;
    if (!twoStep) return true;
    const step = matchCode(openSecret(twoStep.secret), code, twoStep.lastStep);
    if (step === null) return false;
    // A secret saved in plain text by an older version is sealed now that it's read.
    const secret = needsSealing(twoStep.secret) ? sealSecret(twoStep.secret) : twoStep.secret;
    state.adminTwoStep = { ...twoStep, secret, lastStep: step };
    await saveState(state);
    return true;
  });
}

/** Wrong admin tokens: 10 from one address in 15 minutes lock that address out of the token form for 15 minutes. */
export const WRONG_TOKEN_LIMIT = 10;
const wrongTokens = createFailureCounter(WRONG_TOKEN_LIMIT, 15 * 60 * 1000);

export const adminRouter = Router();

adminRouter.get("/api/admin/session", (req, res) => {
  const header = (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
  const denied = checkAdmin({ method: req.method, header });
  // While viewing as a client, pages show the client's view (no admin buttons); Stop viewing goes back.
  if (!denied && viewingAs(req)) {
    sendJson(res, { ok: true, signedIn: false, viewAs: true });
    return;
  }
  sendJson(res, { ok: true, signedIn: !denied });
});

adminRouter.post(
  "/api/admin/session",
  softJson("16kb"),
  asyncHandler(async (req, res) => {
    const body = req.body && typeof req.body === "object" ? (req.body as { token?: unknown; code?: unknown }) : {};
    const token = typeof body.token === "string" ? body.token : "";
    const sender = req.ip ?? "unknown";
    if (wrongTokens.blocked(sender)) {
      sendJson(res, { ok: false, code: "token_locked", error: "Too many wrong tokens. Wait 15 minutes and try again." }, 429);
      return;
    }
    const value = signIn(token);
    if (!value) {
      wrongTokens.fail(sender);
      await delayWrongSignIn();
      sendJson(res, { ok: false, code: "unauthorized", error: "Wrong token." }, 401);
      return;
    }
    // With two-step sign-in on, the right token also needs a code from the authenticator app.
    if (!twoStepSwitchedOff() && (await loadState()).adminTwoStep) {
      if (body.code === undefined || body.code === "") {
        sendJson(res, { ok: false, code: "two_step_required", error: "Enter the 6-digit code from your authenticator app." }, 401);
        return;
      }
      if (codeLocked()) {
        sendJson(res, { ok: false, code: "two_step_locked", error: "Too many wrong codes. Wait 10 minutes and try again." }, 429);
        return;
      }
      if (!(await acceptCode(body.code))) {
        wrongCodes.push(Date.now());
        await delayWrongSignIn();
        sendJson(res, { ok: false, code: "two_step_wrong", error: "That code didn't work. Codes change every 30 seconds; use the newest one." }, 401);
        return;
      }
      wrongCodes = [];
    }
    wrongTokens.clear(sender);
    res.set("Set-Cookie", sessionCookie(value, SESSION_MAX_AGE));
    sendJson(res, { ok: true });
  }),
);

adminRouter.delete(
  "/api/admin/session",
  asyncHandler(async (req, res) => {
    // A signed-in admin signing out ends every admin sign-in, so a copied cookie stops working too. (Anyone else
    // just has their cookies cleared: they can't sign the admin out.)
    const header = (name: string): string | null => {
      const value = req.headers[name.toLowerCase()];
      if (Array.isArray(value)) return value[0] ?? null;
      return value ?? null;
    };
    if (!checkAdmin({ method: req.method, header })) await endAdminSessions();
    // Signing out also ends any "view as client".
    res.set("Set-Cookie", [sessionCookie("", 0), viewAsCookie("", 0)]);
    sendJson(res, { ok: true });
  }),
);

/** Ends every admin sign-in (saved, so it holds after a restart). */
async function endAdminSessions() {
  await exclusive(async () => {
    const state = await loadState();
    state.adminSessionVersion = nextAdminSessionVersion(state.adminSessionVersion);
    await saveState(state);
  });
}

/** Ends every other admin sign-in and keeps this browser signed in, when two-step sign-in is turned on or off. */
async function restartAdminSessions(res: import("express").Response) {
  await endAdminSessions();
  const value = newAdminSession();
  if (value) res.set("Set-Cookie", sessionCookie(value, SESSION_MAX_AGE));
}

/** Whether two-step sign-in is on (admin only). */
adminRouter.get(
  "/api/admin/two-step",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    sendJson(res, {
      ok: true,
      enabled: Boolean(state.adminTwoStep),
      ...(state.adminTwoStep ? { enabledAt: state.adminTwoStep.enabledAt } : {}),
      switchedOff: twoStepSwitchedOff(),
    });
  }),
);

/** Step 1 of turning it on: a new secret for the authenticator app (not used until a code confirms it). */
adminRouter.post(
  "/api/admin/two-step/setup",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const secret = newSecret();
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.adminTwoStep) return false;
      state.adminTwoStepPending = { secret: sealSecret(secret), at: new Date().toISOString() };
      await saveState(state);
      return true;
    });
    if (!result) {
      sendJson(res, { ok: false, code: "already_on", error: "Two-step sign-in is already on." }, 409);
      return;
    }
    const host = (req.headers.host ?? "mayfly").split(":")[0];
    sendJson(res, { ok: true, secret: groupedSecret(secret), otpauth: otpauthUrl(secret, host) });
  }),
);

/** Step 2: a code from the app proves it was added; two-step sign-in is on from now. */
adminRouter.post(
  "/api/admin/two-step/confirm",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const code = req.body && typeof req.body === "object" ? (req.body as { code?: unknown }).code : undefined;
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.adminTwoStep) return "already_on" as const;
      const pending = state.adminTwoStepPending;
      if (!pending || Date.now() - Date.parse(pending.at) > PENDING_MS) return "no_setup" as const;
      const pendingSecret = openSecret(pending.secret);
      const step = matchCode(pendingSecret, code);
      if (step === null || !pendingSecret) return "wrong" as const;
      state.adminTwoStep = { secret: sealSecret(pendingSecret), enabledAt: new Date().toISOString(), lastStep: step };
      delete state.adminTwoStepPending;
      await saveState(state);
      return "on" as const;
    });
    if (result === "on") {
      // Sign-ins made without a code end now.
      await restartAdminSessions(res);
      sendJson(res, { ok: true, enabled: true });
    }
    else if (result === "already_on") sendJson(res, { ok: false, code: result, error: "Two-step sign-in is already on." }, 409);
    else if (result === "no_setup") sendJson(res, { ok: false, code: result, error: "Start the setup again (it expires after 15 minutes)." }, 409);
    else {
      await delayWrongSignIn();
      sendJson(res, { ok: false, code: "two_step_wrong", error: "That code didn't work. Check the app shows Mayfly and use the newest code." }, 400);
    }
  }),
);

/** Turning it off needs a current code too, so a borrowed browser session can't remove it. */
adminRouter.delete(
  "/api/admin/two-step",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const code = req.body && typeof req.body === "object" ? (req.body as { code?: unknown }).code : undefined;
    const result = await exclusive(async () => {
      const state = await loadState();
      if (!state.adminTwoStep) return "off" as const;
      // MAYFLY_ADMIN_TWO_STEP=off on the server (lost phone): no code needed to turn it off.
      if (!twoStepSwitchedOff() && matchCode(openSecret(state.adminTwoStep.secret), code, state.adminTwoStep.lastStep) === null) return "wrong" as const;
      delete state.adminTwoStep;
      delete state.adminTwoStepPending;
      await saveState(state);
      return "off" as const;
    });
    if (result === "off") {
      await restartAdminSessions(res);
      sendJson(res, { ok: true, enabled: false });
    }
    else {
      await delayWrongSignIn();
      sendJson(res, { ok: false, code: "two_step_wrong", error: "That code didn't work." }, 400);
    }
  }),
);

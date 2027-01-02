import express, { Router, type Request, type RequestHandler } from "express";
import { isPaused, cleanName, accountsReady, cleanEmail, cookieFrom, createPasswordUser, passwordProblem, verifyPassword, verifyPasswordEvenly, deviceCookie, deviceKnows, DEVICE_COOKIE, issueDeviceToken, githubOAuthSettings, googleOAuthSettings, googleProfileFrom, hashToken, oauthState, newLoginLink, publicUser, readOauthState, safeNext, takeLoginLink, upsertEmailUser, upsertGithubUser, upsertGoogleUser, USER_COOKIE, userCookie, userIdFromSession, type GithubProfile, type GoogleProfile, type User, hashPassword, withNewSessionVersion, claimedByEmailOwner, emailProven } from "@/lib/accounts";
import { checkAdmin, originMatchesHost } from "@/lib/admin";
import { findResetLink, newResetLink, withResetLink } from "@/lib/reset-links";
import { accountIdOf, teamRoleOf } from "@/lib/teams";
import { claimPending, reposOf } from "@/lib/ownership";
import { getConfig } from "@/lib/config";
import { createFailureCounter, createLimiter } from "@/lib/contact";
import { mailSettings, sendMail } from "@/lib/mailer";
import { exclusive, loadState, saveState } from "@/lib/store";
import { logAccount } from "@/lib/account-log";
import { asyncHandler, sendJson } from "../lib/respond";
import { sendCreatedEmail } from "../lib/created-email";
import { flagNewAccount } from "../lib/signup-flag";
import { cleanReason } from "@/lib/deleted-accounts";
import { removeAccount } from "../lib/remove-account";
import { forgetPerson } from "../lib/forget-person";
import { sleepEnvironment } from "@/lib/lifecycle";
import { createHash, randomBytes } from "node:crypto";
import { askForCode, canConfirm, confirmPage, mustConfirm, unconfirmed } from "../lib/confirm-email";
import { finishSignIn } from "../lib/two-step-signin";
import { viewingAs } from "../middleware/view-as";

/**
 * User sign-in (separate from the admin token):
 *   GET    /api/auth/session            who is signed in: { signedIn, user?, admin }
 *   DELETE /api/auth/session            sign out
 *   POST   /api/auth/signup             { name?, email, password } create an account with a password
 *   POST   /api/auth/password           { email, password } sign in with a password
 *   POST   /api/auth/email              { email, next? } sends a one-time sign-in link
 *   GET    /api/auth/email/verify       ?token=… from that link: signs in, then goes to `next`
 *   GET    /api/auth/github             ?next=… goes to GitHub to sign in
 *   GET    /api/auth/github/callback    GitHub comes back here
 *   GET    /api/auth/google             ?next=… goes to Google to sign in
 *   GET    /api/auth/google/callback    Google comes back here
 *   GET    /api/auth/methods            which ways to sign in are set up on this server
 */
export const authRouter = Router();

const STATE_COOKIE = "mayfly_gh_state";

/** Development only: show the sign-in link on the page instead of emailing it. Never in production. */
function devLinksOn() {
  return process.env.MAYFLY_DEV_SIGNIN_LINKS === "1" && process.env.NODE_ENV !== "production";
}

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

// 3 links per address in 10 minutes, 10 per sender, 100 an hour overall.
const perAddress = createLimiter(3, 10 * 60 * 1000);
const perSender = createLimiter(10, 10 * 60 * 1000);
const overall = createLimiter(100, 60 * 60 * 1000);

// Password sign-in: 30 tries per sender in 10 minutes. Wrong passwords: 10 per email from one sender in 10 minutes,
// and 30 per email from everyone in an hour. That last limit doesn't apply to a browser that has signed in to the
// email before, so strangers' wrong tries can't keep the owner out. Sign-ups: 10 per sender an hour.
const passwordPerSender = createLimiter(30, 10 * 60 * 1000);
const wrongFromSender = createFailureCounter(10, 10 * 60 * 1000);
const wrongForEmail = createFailureCounter(30, 60 * 60 * 1000);
const signupPerSender = createLimiter(10, 60 * 60 * 1000);
/**
 * "An account already exists for this email" helps a client who forgot they signed up, but it also tells a stranger
 * who is a client. One address gets that answer 5 times an hour; after that, the same "too many tries" as anyone.
 */
const existsPerSender = createLimiter(5, 60 * 60 * 1000);
const EXISTS_ANSWER = { ok: false, code: "exists", field: "email", error: "An account already exists for this email. Use Sign in instead." };
const TOO_MANY_EXISTS = { ok: false, code: "rate_limited", error: "Too many tries just now. Try again later." };

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

function baseUrl() {
  return getConfig().previewBaseUrl.replace(/\/$/, "");
}

function stateCookie(value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${STATE_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth/github; Max-Age=${maxAge}${secure}`;
}

const SIGNUP_COOKIE = "mayfly_gh_signup";
/** Remembers, across the GitHub round trip, that this was "Create account" rather than "Sign in". */
function signupCookie(on: boolean) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SIGNUP_COOKIE}=${on ? "1" : ""}; HttpOnly; SameSite=Lax; Path=/api/auth/github; Max-Age=${on ? 600 : 0}${secure}`;
}

const EXISTS_MESSAGE = "An account already exists for this. Use Sign in instead.";

/** The signed-in user for a request, or null. */
export async function currentUser(req: Request): Promise<User | null> {
  const id = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  if (!id) return null;
  const state = await loadState();
  return state.users?.find((user) => user.id === id) ?? null;
}

function signInPage(problem: string, next = "/board") {
  return `/signin?error=${encodeURIComponent(problem)}&next=${encodeURIComponent(next)}`;
}

authRouter.get(
  "/api/auth/methods",
  (_req, res) => {
    sendJson(res, {
      ok: true,
      ready: accountsReady(),
      github: Boolean(githubOAuthSettings()),
      google: Boolean(googleOAuthSettings()),
      email: mailSettings().ok || devLinksOn(),
      password: accountsReady(),
    });
  },
);

authRouter.get(
  "/api/auth/session",
  asyncHandler(async (req, res) => {
    const user = await currentUser(req);
    const admin = !checkAdmin({ method: "GET", header: header(req) });
    let team: { role: "owner" | "admin" | "member"; owner?: string } | undefined;
    if (user) {
      const state = await loadState();
      const ownerId = accountIdOf(state.users, user.id);
      team = ownerId === user.id ? { role: "owner" } : { role: teamRoleOf(state.users, user.id), owner: state.users?.find((item) => item.id === ownerId)?.name };
    }
    sendJson(res, {
      ok: true,
      signedIn: Boolean(user),
      admin,
      ...(user ? { user: publicUser(user), team, hasPassword: Boolean(user.passwordHash), account: { id: user.id, createdAt: user.createdAt } } : {}),
      ...(user && unconfirmed(user) ? { confirmEmail: true } : {}),
      ...(user?.emailChange ? { pendingEmail: user.emailChange.email } : {}),
      // An admin looking at Mayfly as this client (read-only).
      ...(user && viewingAs(req) === user.id ? { viewAs: true } : {}),
    });
  }),
);

/**
 * Change (or, for an account made with GitHub or an email link, set) the signed-in user's password.
 * { current?, password }: current is required when the account already has a password.
 */
authRouter.post(
  "/api/auth/password/change",
  withJson,
  asyncHandler(async (req, res) => {
    const signedIn = await currentUser(req);
    if (!signedIn) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const problem = passwordProblem(body.password);
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", field: "password", error: problem }, 400);
      return;
    }
    if (!passwordPerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === signedIn.id);
      if (!found) return "gone" as const;
      if (found.passwordHash && !verifyPassword(body.current, found.passwordHash)) return "wrong" as const;
      // A new password ends every other sign-in to this account; this browser gets a fresh one below.
      const updated = withNewSessionVersion({ ...found, passwordHash: hashPassword(String(body.password)) });
      state.users = (state.users ?? []).map((item) => (item.id === found.id ? updated : item));
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "password_changed", detail: `${found.name} changed their password` });
      await saveState(state);
      return "ok" as const;
    });
    if (result === "gone") {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    if (result === "wrong") {
      sendJson(res, { ok: false, code: "wrong", field: "current", error: "Your current password isn't right." }, 400);
      return;
    }
    // Every sign-in ends, this one too: the person signs in again with the new password.
    res.set("Set-Cookie", userCookie("", 0));
    sendJson(res, { ok: true, signedOut: true, next: "/signin?changed=1" });
  }),
);

// Profile changes and account deletion: 20 tries per sender in 10 minutes.
const profilePerSender = createLimiter(20, 10 * 60 * 1000);
const EMAIL_CHANGE_SECONDS = 60 * 60;

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** POST /api/auth/profile { name }: the signed-in person changes their own name. */
authRouter.post(
  "/api/auth/profile",
  withJson,
  asyncHandler(async (req, res) => {
    if (!originMatchesHost(header(req))) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    const signedIn = await currentUser(req);
    if (!signedIn) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name);
    if (!name) {
      sendJson(res, { ok: false, code: "invalid", field: "name", error: "Enter your name." }, 400);
      return;
    }
    if (!profilePerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    const user = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === signedIn.id);
      if (!found) return null;
      if (found.name === name) return found;
      const updated = { ...found, name };
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "profile_changed", detail: `${found.name} changed their name to ${name}` });
      state.users = (state.users ?? []).map((item) => (item.id === found.id ? updated : item));
      await saveState(state);
      return updated;
    });
    if (!user) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    sendJson(res, { ok: true, user: publicUser(user) });
  }),
);

/**
 * POST /api/auth/email/change { email, password? }: the signed-in person changes their email. The current password is
 * needed when the account has one. With email set up, Mayfly sends a link to the new address and the email changes
 * when it is opened (1 hour), so nobody can move an account to an address they don't own; the old address gets a
 * notice. Without email, it changes at once but counts as unproven, like an email typed on the Sign up form.
 */
authRouter.post(
  "/api/auth/email/change",
  withJson,
  asyncHandler(async (req, res) => {
    if (!originMatchesHost(header(req))) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    const signedIn = await currentUser(req);
    if (!signedIn) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = cleanEmail(body.email);
    if (!email) {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "Enter a valid email address." }, 400);
      return;
    }
    if (!profilePerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    const mail = mailSettings();
    const token = randomBytes(24).toString("base64url");
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === signedIn.id);
      if (!found) return { code: "gone" as const };
      if (found.passwordHash && !verifyPasswordEvenly(body.password, found.passwordHash)) return { code: "wrong" as const };
      if (found.email === email) return { code: "same" as const };
      if ((state.users ?? []).some((item) => item.id !== found.id && item.email === email)) return { code: "taken" as const };
      let updated: User;
      if (mail.ok) {
        updated = { ...found, emailChange: { email, hash: tokenHash(token), expiresAt: new Date(Date.now() + EMAIL_CHANGE_SECONDS * 1000).toISOString() } };
      } else {
        const { emailChange: _pending, ...rest } = found;
        void _pending;
        updated = { ...rest, email, emailUnverified: true };
        logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "profile_changed", detail: `${found.name} changed their email from ${found.email ?? "none"} to ${email}` });
      }
      state.users = (state.users ?? []).map((item) => (item.id === found.id ? updated : item));
      await saveState(state);
      return { code: "ok" as const, user: updated, oldEmail: found.email };
    });
    if (result.code === "gone") {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    if (result.code === "wrong") {
      sendJson(res, { ok: false, code: "wrong", field: "password", error: "Your password isn't right." }, 400);
      return;
    }
    if (result.code === "same") {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "That is already your email." }, 400);
      return;
    }
    if (result.code === "taken") {
      sendJson(res, { ok: false, code: "taken", field: "email", error: "Another account already uses this email." }, 409);
      return;
    }
    if (!mail.ok) {
      sendJson(res, { ok: true, pending: false, user: publicUser(result.user) });
      return;
    }
    const url = `${baseUrl()}/api/auth/email/change/confirm?token=${encodeURIComponent(token)}`;
    try {
      await sendMail(mail.settings.target, {
        from: mail.settings.from,
        to: [email],
        subject: "Confirm your new Mayfly email",
        text: `Hi ${result.user.name},\n\nOpen this link to make ${email} the email for your Mayfly account:\n\n${url}\n\nIt works once, for 1 hour. Until then, sign in with your old email. If you didn't ask for this, you can ignore this email.`,
      });
    } catch (error) {
      console.error("Email change email failed", error instanceof Error ? error.message : error);
      sendJson(res, { ok: false, code: "send_failed", error: "The email couldn't be sent. Try again in a moment." }, 502);
      return;
    }
    if (result.oldEmail) {
      sendMail(mail.settings.target, {
        from: mail.settings.from,
        to: [result.oldEmail],
        subject: "Your Mayfly email is being changed",
        text: `Hi ${result.user.name},\n\nSomeone signed in to your Mayfly account asked to change its email to ${email}. It changes only once that address confirms it.\n\nIf this wasn't you, change your password now and contact us.`,
      }).catch((error) => console.error("Email change notice failed", error instanceof Error ? error.message : error));
    }
    sendJson(res, { ok: true, pending: true, email });
  }),
);

/** GET /api/auth/email/change/confirm?token=: the link from the email above. Changes the email and opens /account. */
authRouter.get(
  "/api/auth/email/change/confirm",
  asyncHandler(async (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const hash = token && token.length <= 100 ? tokenHash(token) : "";
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = hash ? state.users?.find((item) => item.emailChange?.hash === hash && Date.parse(item.emailChange.expiresAt) > Date.now()) : undefined;
      if (!found?.emailChange) return "expired" as const;
      const email = found.emailChange.email;
      const { emailChange: _pending, ...rest } = found;
      void _pending;
      if ((state.users ?? []).some((item) => item.id !== found.id && item.email === email)) {
        // The link proved the new address, not the one they keep.
        state.users = (state.users ?? []).map((item) => (item.id === found.id ? (rest as User) : item));
        await saveState(state);
        return "taken" as const;
      }
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "profile_changed", detail: `${found.name} changed their email from ${found.email ?? "none"} to ${email}` });
      state.users = (state.users ?? []).map((item) => (item.id === found.id ? { ...emailProven<User>(rest), email } : item));
      if (found.email) state.loginLinks = state.loginLinks?.filter((link) => link.email !== found.email);
      await saveState(state);
      return "ok" as const;
    });
    res.redirect(302, `/account?email=${result === "ok" ? "changed" : result}`);
  }),
);

/**
 * DELETE /api/auth/account { password?, confirm }: the signed-in person deletes their own account, for good. They
 * type their password (or, without one, their email) to confirm. Same rules as an admin deleting it: paid orders and
 * invoices stay for the records, a team owner removes their members first.
 */
authRouter.delete(
  "/api/auth/account",
  withJson,
  asyncHandler(async (req, res) => {
    if (!originMatchesHost(header(req))) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    const signedIn = await currentUser(req);
    if (!signedIn) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    if (!profilePerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.id === signedIn.id);
      if (!found) return { code: "gone" as const };
      if (found.passwordHash) {
        if (!verifyPasswordEvenly(body.password, found.passwordHash)) return { code: "wrong" as const };
      } else if (found.email ? cleanEmail(body.confirm) !== found.email : String(body.confirm ?? "").trim().toUpperCase() !== "DELETE") {
        // No password: type your email to confirm, or DELETE when the account has no email (GitHub kept it private).
        return { code: "confirm" as const, noEmail: !found.email };
      }
      const removed = removeAccount(state, found.id, {
        actorId: found.id,
        detail: (user) => (user.teamOwnerId ? `${user.name} deleted their account and left the team` : `${user.name} deleted their own account`),
        reason: cleanReason(body.reason),
      });
      if (!removed) return { code: "gone" as const };
      if ("members" in removed) return { code: "has_team" as const, members: removed.members };
      await saveState(state);
      return { code: "ok" as const, removed };
    });
    if (result.code === "gone") {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    if (result.code === "wrong") {
      sendJson(res, { ok: false, code: "wrong", field: "password", error: "Your password isn't right." }, 400);
      return;
    }
    if (result.code === "confirm") {
      sendJson(res, { ok: false, code: "invalid", field: "confirm", error: result.noEmail ? "Type DELETE to confirm." : "Type your email to confirm." }, 400);
      return;
    }
    if (result.code === "has_team") {
      const n = result.members;
      sendJson(res, { ok: false, code: "has_team", members: n, error: `You have ${n} team member${n === 1 ? "" : "s"}. Remove them on the Team page first.` }, 409);
      return;
    }
    for (const id of result.removed.running) await sleepEnvironment(id).catch(() => null);
    await forgetPerson(signedIn.id);
    console.log(`[accounts] ${signedIn.id} deleted their own account (${result.removed.freed.length} repositories freed)`);
    res.set("Set-Cookie", userCookie("", 0));
    sendJson(res, { ok: true, next: "/" });
  }),
);

authRouter.delete("/api/auth/session", (_req, res) => {
  res.set("Set-Cookie", userCookie("", 0));
  sendJson(res, { ok: true });
});

authRouter.post(
  "/api/auth/email",
  withJson,
  asyncHandler(async (req, res) => {
    if (!accountsReady()) {
      sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = cleanEmail(body.email);
    if (!email) {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "Enter a valid email address." }, 400);
      return;
    }
    const devLinks = devLinksOn();
    const mail = mailSettings();
    if (!mail.ok && !devLinks) {
      sendJson(res, { ok: false, code: "no_email", error: "Email sign-in isn't set up on this server. Sign in with GitHub instead." }, 503);
      return;
    }
    if (!perAddress(email) || !perSender(req.ip ?? "unknown") || !overall("all")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many sign-in emails just now. Try again in a few minutes." }, 429);
      return;
    }
    let name = cleanName(body.name);
    let alreadyHas = false;
    if (body.create === true || name) {
      const existing = (await loadState()).users?.some((user) => user.email === email);
      if (existing && mail.ok) {
        // With email set up, answer as for a new account and tell the owner in the email instead, so this form
        // can't be used to check who has an account.
        alreadyHas = true;
        name = undefined;
      } else if (existing) {
        if (!existsPerSender(req.ip ?? "unknown")) {
          sendJson(res, TOO_MANY_EXISTS, 429);
          return;
        }
        sendJson(res, EXISTS_ANSWER, 409);
        return;
      }
    }
    const { token, link } = newLoginLink(email, safeNext(body.next), Date.now(), name);
    await exclusive(async () => {
      const state = await loadState();
      state.loginLinks = [...(state.loginLinks ?? []), link];
      await saveState(state);
    });
    const url = `${baseUrl()}/api/auth/email/verify?token=${encodeURIComponent(token)}`;
    if (mail.ok) {
      try {
        await sendMail(mail.settings.target, {
          from: mail.settings.from,
          to: [email],
          subject: alreadyHas ? "You already have a Mayfly account" : name ? "Finish creating your Mayfly account" : "Your Mayfly sign-in link",
          text: alreadyHas
            ? `Someone (hopefully you) asked to create a Mayfly account for this email, but you already have one.\n\nOpen this link to sign in to it:\n\n${url}\n\nIt works once, for 15 minutes. If this wasn't you, you can ignore this email.`
            : name
            ? `Hi ${name},\n\nOpen this link to finish creating your Mayfly account and sign in:\n\n${url}\n\nIt works once, for 15 minutes. If you didn't ask for an account, you can ignore this email.`
            : `Open this link to sign in to Mayfly:\n\n${url}\n\nIt works once, for 15 minutes. If you didn't ask to sign in, you can ignore this email.`,
        });
      } catch (error) {
        console.error("Sign-in email failed", error instanceof Error ? error.message : error);
        sendJson(res, { ok: false, code: "send_failed", error: "The email couldn't be sent. Try again in a moment." }, 502);
        return;
      }
    } else {
      console.log(`[sign-in] link for ${email}: ${url}`);
    }
    sendJson(res, { ok: true, ...(devLinks && !mail.ok ? { devLink: url } : {}) });
  }),
);

/**
 * POST /api/auth/signup { name?, email, password, next? }: creates an account with a password. With email set up, a code
 * goes to the address and /signin/confirm asks for it; typing it signs in. Without, they sign in with the password.
 */
authRouter.post(
  "/api/auth/signup",
  withJson,
  asyncHandler(async (req, res) => {
    if (!accountsReady()) {
      sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = cleanEmail(body.email);
    if (!email) {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "Enter a valid email address." }, 400);
      return;
    }
    const problem = passwordProblem(body.password);
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", field: "password", error: problem }, 400);
      return;
    }
    if (!signupPerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many new accounts from here just now. Try again later." }, 429);
      return;
    }
    const created = await exclusive(async () => {
      const state = await loadState();
      const made = createPasswordUser(state.users, { email, password: String(body.password), name: cleanName(body.name), confirmFirst: canConfirm() });
      if (made.exists) return null;
      state.users = made.users;
      await saveState(state);
      return made.user;
    });
    if (!created) {
      if (!existsPerSender(req.ip ?? "unknown")) {
        sendJson(res, TOO_MANY_EXISTS, 429);
        return;
      }
      sendJson(res, EXISTS_ANSWER, 409);
      return;
    }
    // No session: new accounts sign in themselves before they can buy.
    flagNewAccount(res, "password");
    if (mustConfirm(created)) {
      // "Your account has been created" follows once the code is typed.
      const next = await askForCode(res, created, safeNext(body.next));
      if (next) {
        sendJson(res, { ok: true, created: true, confirm: true, next }, 201);
        return;
      }
    }
    // Without the typed name: nobody has shown yet that this email is theirs (see createdEmail).
    const mailed = sendCreatedEmail({ email: created.email });
    sendJson(res, { ok: true, created: true, next: safeNext(body.next), ...(mailed ? { mailed } : {}) }, 201);
  }),
);

/** POST /api/auth/password { email, password, next? }: signs in to an account that has a password. */
authRouter.post(
  "/api/auth/password",
  withJson,
  asyncHandler(async (req, res) => {
    if (!accountsReady()) {
      sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = cleanEmail(body.email);
    if (!email || typeof body.password !== "string" || !body.password) {
      sendJson(res, { ok: false, code: "invalid", error: "Enter your email and password." }, 400);
      return;
    }
    const sender = req.ip ?? "unknown";
    const senderKey = `${email}\n${sender}`;
    const knownDevice = deviceKnows(cookieFrom(req.headers.cookie, DEVICE_COOKIE), email);
    if (!passwordPerSender(sender) || wrongFromSender.blocked(senderKey) || (!knownDevice && wrongForEmail.blocked(email))) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    const user = await exclusive(async () => {
      const state = await loadState();
      const found = state.users?.find((item) => item.email === email);
      if (!verifyPasswordEvenly(body.password, found?.passwordHash) || !found) return null;
      if (isPaused(state.users, found.id)) return "paused" as const;
      // Not signed in yet: the code comes first.
      if (mustConfirm(found)) return found;
      const updated = { ...found, lastSignInAt: new Date().toISOString() };
      state.users = (state.users ?? []).map((item) => (item.id === found.id ? updated : item));
      await saveState(state);
      return updated;
    });
    if (user === "paused") {
      sendJson(res, { ok: false, code: "paused", error: "This account is paused. Contact us to turn it back on." }, 403);
      return;
    }
    if (!user) {
      wrongFromSender.fail(senderKey);
      wrongForEmail.fail(email);
      sendJson(
        res,
        {
          ok: false,
          code: "wrong",
          error: "That email and password don't match. Accounts made with Google, GitHub or an email link have no password: sign in that way instead.",
        },
        401,
      );
      return;
    }
    if (mustConfirm(user)) {
      wrongFromSender.clear(senderKey);
      const next = await askForCode(res, user, safeNext(body.next));
      sendJson(res, next ? { ok: true, confirm: true, next } : { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, next ? 200 : 503);
      return;
    }
    // With two-step sign-in on, this only gets as far as the code page (no sign-in yet).
    const done = finishSignIn(res, user, safeNext(body.next));
    if (!done) {
      sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
      return;
    }
    wrongFromSender.clear(senderKey);
    // The password was right, so this browser counts as one this email signs in from (see the lockout above).
    const device = issueDeviceToken(email);
    if (device) res.append("Set-Cookie", deviceCookie(device));
    if (done.twoStep) {
      sendJson(res, { ok: true, twoStep: true, next: done.next });
      return;
    }
    // An account from before codes existed is asked once to confirm its email, and can say "Not now".
    const ask = unconfirmed(user) && !user.emailCodeAskedAt;
    if (ask) {
      await exclusive(async () => {
        const state = await loadState();
        const found = state.users?.find((item) => item.id === user.id);
        if (!found) return;
        found.emailCodeAskedAt = new Date().toISOString();
        await saveState(state);
      });
    }
    sendJson(res, { ok: true, next: ask ? confirmPage(done.next) : done.next, user: publicUser(user) });
  }),
);

authRouter.get(
  "/api/auth/email/verify",
  asyncHandler(async (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const result = await exclusive(async () => {
      const state = await loadState();
      const taken = takeLoginLink(state.loginLinks, token);
      if (!taken) return null;
      const { user, users, created } = upsertEmailUser(state.users, taken.link.email, new Date().toISOString(), taken.link.name);
      state.users = users;
      state.loginLinks = taken.links;
      await saveState(state);
      return { user, next: taken.link.next, created };
    });
    const done = result ? finishSignIn(res, result.user, result.next) : null;
    if (!result || !done) {
      res.redirect(302, signInPage("This sign-in link has expired or was already used. Ask for a new one."));
      return;
    }
    if (result.created) flagNewAccount(res, "email", sendCreatedEmail(result.user));
    res.redirect(302, done.next);
  }),
);

authRouter.get("/api/auth/github", (req, res) => {
  const next = safeNext(req.query.next);
  const settings = githubOAuthSettings();
  const state = oauthState(next);
  if (!settings || !state) {
    res.redirect(302, signInPage("GitHub sign-in isn't set up on this server yet.", next));
    return;
  }
  const url = new URL(`${settings.web}/login/oauth/authorize`);
  url.searchParams.set("client_id", settings.clientId);
  url.searchParams.set("redirect_uri", `${baseUrl()}/api/auth/github/callback`);
  url.searchParams.set("scope", "read:user user:email");
  url.searchParams.set("state", state.state);
  url.searchParams.set("allow_signup", "true");
  res.set("Set-Cookie", [stateCookie(state.nonce, 600), signupCookie(req.query.signup === "1")]);
  res.redirect(302, url.toString());
});

async function githubProfile(settings: NonNullable<ReturnType<typeof githubOAuthSettings>>, code: string): Promise<GithubProfile | null> {
  const tokenRes = await fetch(`${settings.web}/login/oauth/access_token`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      code,
      redirect_uri: `${baseUrl()}/api/auth/github/callback`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const tokenBody = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
  if (!tokenRes.ok || !tokenBody.access_token) return null;
  const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${tokenBody.access_token}`, "User-Agent": "mayfly" };
  const userRes = await fetch(`${settings.api}/user`, { headers, signal: AbortSignal.timeout(10000) });
  const user = (await userRes.json().catch(() => ({}))) as { id?: number; login?: string; name?: string | null; avatar_url?: string | null };
  if (!userRes.ok || typeof user.id !== "number" || typeof user.login !== "string") return null;
  let email: string | null = null;
  try {
    const emailRes = await fetch(`${settings.api}/user/emails`, { headers, signal: AbortSignal.timeout(10000) });
    const emails = (await emailRes.json().catch(() => [])) as { email?: string; primary?: boolean; verified?: boolean }[];
    if (emailRes.ok && Array.isArray(emails)) email = emails.find((e) => e.primary && e.verified)?.email ?? null;
  } catch {
    // Sign in without an email; it can be added later.
  }
  return { id: user.id, login: user.login, name: user.name ?? null, avatarUrl: user.avatar_url ?? null, email };
}

authRouter.get(
  "/api/auth/github/callback",
  asyncHandler(async (req, res) => {
    const settings = githubOAuthSettings();
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const stateParam = typeof req.query.state === "string" ? req.query.state : "";
    const checked = readOauthState(stateParam, cookieFrom(req.headers.cookie, STATE_COOKIE));
    res.append("Set-Cookie", stateCookie("", 0));
    const signup = cookieFrom(req.headers.cookie, SIGNUP_COOKIE) === "1";
    res.append("Set-Cookie", signupCookie(false));
    if (!settings || !checked || !code) {
      res.redirect(302, signInPage("GitHub sign-in didn't finish. Try again."));
      return;
    }
    let profile: GithubProfile | null = null;
    try {
      profile = await githubProfile(settings, code);
    } catch (error) {
      console.error("GitHub sign-in failed", error instanceof Error ? error.message : error);
    }
    if (!profile) {
      res.redirect(302, signInPage("GitHub didn't confirm the sign-in. Try again.", checked.next));
      return;
    }
    const found = profile;
    const foundEmail = cleanEmail(found.email);
    const user = await exclusive(async () => {
      const state = await loadState();
      // "Create account" with a GitHub account (or its email) that already has a Mayfly account: say so, don't sign in.
      if (signup && state.users?.some((item) => item.githubId === found.id || (foundEmail && item.email === foundEmail))) return null;
      const result = upsertGithubUser(state.users, found);
      state.users = result.users;
      // Repositories this GitHub account connected before it had a Mayfly account become theirs now.
      // (A team member's repositories go to their team.)
      state.repoOwners = claimPending(state.repoOwners, { ...result.user, id: accountIdOf(result.users, result.user.id) }).owners;
      await saveState(state);
      return result;
    });
    if (!user) {
      res.redirect(302, `${signInPage(EXISTS_MESSAGE, checked.next)}&tab=signup`);
      return;
    }
    const done = finishSignIn(res, user.user, checked.next);
    if (!done) {
      res.redirect(302, signInPage("Sign-in isn't set up on this server yet."));
      return;
    }
    if (user.created) flagNewAccount(res, "github", sendCreatedEmail({ email: user.user.email, name: user.user.name }));
    res.redirect(302, done.next);
  }),
);

const GOOGLE_STATE_COOKIE = "mayfly_google_state";
const GOOGLE_SIGNUP_COOKIE = "mayfly_google_signup";
/** The two short cookies for the Google round trip, as for GitHub: the state's nonce, and "Create account" or not. */
function googleCookies(nonce: string, signup: boolean) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const cookie = (name: string, value: string) => `${name}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=${value ? 600 : 0}${secure}`;
  return [cookie(GOOGLE_STATE_COOKIE, nonce), cookie(GOOGLE_SIGNUP_COOKIE, signup ? "1" : "")];
}

authRouter.get("/api/auth/google", (req, res) => {
  const next = safeNext(req.query.next);
  const settings = googleOAuthSettings();
  const state = oauthState(next);
  if (!settings || !state) {
    res.redirect(302, signInPage("Google sign-in isn't set up on this server yet.", next));
    return;
  }
  const url = new URL(settings.authUrl);
  url.searchParams.set("client_id", settings.clientId);
  url.searchParams.set("redirect_uri", `${baseUrl()}/api/auth/google/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state.state);
  // Google repeats this in its answer, so an answer meant for another browser is refused.
  url.searchParams.set("nonce", hashToken(state.nonce));
  url.searchParams.set("prompt", "select_account");
  res.set("Set-Cookie", googleCookies(state.nonce, req.query.signup === "1"));
  res.redirect(302, url.toString());
});

async function googleProfile(settings: NonNullable<ReturnType<typeof googleOAuthSettings>>, code: string, nonce: string): Promise<GoogleProfile | null> {
  const tokenRes = await fetch(settings.tokenUrl, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: `${baseUrl()}/api/auth/google/callback`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const body = (await tokenRes.json().catch(() => ({}))) as { id_token?: string; error?: string };
  if (!tokenRes.ok) {
    // "invalid_client" or "redirect_uri_mismatch" means the settings are wrong, so say it in the log.
    console.error("Google sign-in failed", typeof body.error === "string" ? body.error.slice(0, 80) : `HTTP ${tokenRes.status}`);
    return null;
  }
  return googleProfileFrom(body.id_token, { clientId: settings.clientId, nonce: hashToken(nonce) });
}

authRouter.get(
  "/api/auth/google/callback",
  asyncHandler(async (req, res) => {
    const settings = googleOAuthSettings();
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const nonce = cookieFrom(req.headers.cookie, GOOGLE_STATE_COOKIE);
    const checked = readOauthState(typeof req.query.state === "string" ? req.query.state : "", nonce);
    const signup = cookieFrom(req.headers.cookie, GOOGLE_SIGNUP_COOKIE) === "1";
    for (const cookie of googleCookies("", false)) res.append("Set-Cookie", cookie);
    if (!settings || !checked || !code) {
      res.redirect(302, signInPage("Google sign-in didn't finish. Try again."));
      return;
    }
    let found: GoogleProfile | null = null;
    try {
      found = await googleProfile(settings, code, nonce);
    } catch (error) {
      console.error("Google sign-in failed", error instanceof Error ? error.message : error);
    }
    if (!found) {
      res.redirect(302, signInPage("Google didn't confirm the sign-in. Try again.", checked.next));
      return;
    }
    const profile = found;
    const result = await exclusive(async () => {
      const state = await loadState();
      // "Create account" with a Google account (or its email) that already has a Mayfly account: say so, don't sign in.
      if (signup && state.users?.some((item) => item.googleId === profile.id || item.email === profile.email)) return "exists" as const;
      const made = upsertGoogleUser(state.users, profile);
      if (!made) return "other_way" as const;
      state.users = made.users;
      await saveState(state);
      return made;
    });
    if (result === "exists") {
      res.redirect(302, `${signInPage(EXISTS_MESSAGE, checked.next)}&tab=signup`);
      return;
    }
    if (result === "other_way") {
      res.redirect(302, signInPage("This email already has a Mayfly account. Sign in the way you did before.", checked.next));
      return;
    }
    const done = finishSignIn(res, result.user, checked.next);
    if (!done) {
      res.redirect(302, signInPage("Sign-in isn't set up on this server yet."));
      return;
    }
    if (result.created) flagNewAccount(res, "google", sendCreatedEmail({ email: result.user.email, name: result.user.name }));
    res.redirect(302, done.next);
  }),
);

/** GET /api/auth/repos: the signed-in user's repositories. */
authRouter.get(
  "/api/auth/repos",
  asyncHandler(async (req, res) => {
    const id = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    if (!id) {
      sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your repositories." }, 401);
      return;
    }
    const state = await loadState();
    if (!state.users?.some((user) => user.id === id)) {
      sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your repositories." }, 401);
      return;
    }
    sendJson(res, { ok: true, repositories: [...reposOf(state.repoOwners, accountIdOf(state.users, id))].sort() });
  }),
);

// Reset links: 20 tries per sender in 10 minutes.
const resetPerSender = createLimiter(20, 10 * 60 * 1000);

/**
 * POST /api/auth/forgot { email }: emails a one-time link (1 hour) to set a new password. Needs email set up on the
 * server (SMTP_URL and REPORT_EMAIL_FROM). The answer is the same whether or not an account has that email, and the
 * email is sent after answering, so neither the reply nor its timing says who has an account.
 */
authRouter.post(
  "/api/auth/forgot",
  withJson,
  asyncHandler(async (req, res) => {
    if (!accountsReady()) {
      sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
      return;
    }
    const email = cleanEmail((req.body as { email?: unknown } | undefined)?.email);
    if (!email) {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "Enter a valid email address." }, 400);
      return;
    }
    const devLinks = devLinksOn();
    const mail = mailSettings();
    if (!mail.ok && !devLinks) {
      sendJson(res, { ok: false, code: "no_email", error: "Email isn't set up on this server yet. Ask us through Contact us for a reset link." }, 503);
      return;
    }
    if (!perAddress(email) || !perSender(req.ip ?? "unknown") || !overall("all")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many emails just now. Try again in a few minutes." }, 429);
      return;
    }
    const made = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.email === email);
      if (!user) return null;
      const { token, link } = newResetLink(user.id, Date.now(), { byEmail: true });
      state.resetLinks = withResetLink(state.resetLinks, link);
      logAccount(state, { accountId: accountIdOf(state.users, user.id), actorId: user.id, kind: "reset_link_made", detail: `${user.name} asked for a password reset email` });
      await saveState(state);
      return { token, user };
    });
    const url = made ? `${baseUrl()}/reset?token=${encodeURIComponent(made.token)}` : null;
    sendJson(res, { ok: true, ...(devLinks && !mail.ok && url ? { devLink: url } : {}) });
    if (!made || !url) return;
    if (!mail.ok) {
      console.log(`[accounts] password reset link for ${made.user.id}: ${url}`);
      return;
    }
    sendMail(mail.settings.target, {
      from: mail.settings.from,
      to: [email],
      subject: "Reset your Mayfly password",
      text: `Hi ${made.user.name},\n\nOpen this link to choose a new Mayfly password:\n\n${url}\n\nIt works once, for 1 hour. If you didn't ask for this, you can ignore this email: your password stays the same.`,
    }).catch((error) => console.error("Password reset email failed", error instanceof Error ? error.message : error));
  }),
);

/** GET /api/auth/reset/:token: whose password a reset link is for (no sign-in needed). */
authRouter.get(
  "/api/auth/reset/:token",
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const link = findResetLink(state.resetLinks, req.params.token);
    const user = link ? state.users?.find((item) => item.id === link.userId) : undefined;
    if (!link || !user) {
      sendJson(res, { ok: false, code: "not_found", error: "This reset link has expired or was already used. Ask for a new one with Forgot your password on the Sign in page, or through Contact us." }, 404);
      return;
    }
    sendJson(res, { ok: true, name: user.name, email: user.email ?? null, expiresAt: link.expiresAt });
  }),
);

/** POST /api/auth/reset/:token { password }: sets a new password, uses up the link and signs in. */
authRouter.post(
  "/api/auth/reset/:token",
  withJson,
  asyncHandler(async (req, res) => {
    if (!originMatchesHost(header(req))) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    if (!resetPerSender(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);
      return;
    }
    const password = (req.body as { password?: unknown } | undefined)?.password;
    const weak = passwordProblem(password);
    if (weak) {
      sendJson(res, { ok: false, code: "invalid", field: "password", error: weak }, 400);
      return;
    }
    const token = String(req.params.token ?? "");
    const user = await exclusive(async () => {
      const state = await loadState();
      const link = findResetLink(state.resetLinks, token);
      const found = link ? state.users?.find((item) => item.id === link.userId) : undefined;
      if (!link || !found) return null;
      // An emailed link proves the email is theirs, which also settles an account made on the Sign up form.
      // One the admin passed on doesn't prove that, but lets in someone whose confirmation code never arrives.
      const base = link.byEmail ? claimedByEmailOwner(found) : { ...found, confirmFirst: undefined };
      const updated = withNewSessionVersion({ ...base, passwordHash: hashPassword(String(password)), lastSignInAt: new Date().toISOString() });
      state.users = (state.users ?? []).map((item) => (item.id === found.id ? updated : item));
      state.resetLinks = (state.resetLinks ?? []).filter((item) => item.userId !== found.id);
      logAccount(state, { accountId: accountIdOf(state.users, found.id), actorId: found.id, kind: "password_changed", detail: `${found.name} set a new password with a reset link` });
      await saveState(state);
      return updated;
    });
    if (!user) {
      sendJson(res, { ok: false, code: "not_found", error: "This reset link has expired or was already used. Ask for a new one with Forgot your password on the Sign in page, or through Contact us." }, 404);
      return;
    }
    // Earlier sign-ins have ended; the person signs in again with the new password (and their two-step code).
    res.set("Set-Cookie", userCookie("", 0));
    console.log(`[accounts] ${user.id} set a new password with a reset link`);
    sendJson(res, { ok: true, signedOut: true, next: "/signin?changed=1" });
  }),
);

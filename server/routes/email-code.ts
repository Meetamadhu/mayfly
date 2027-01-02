import express, { Router, type Request } from "express";
import { CONFIRM_COOKIE, confirmCookie, cookieFrom, emailCodeKey, emailProven, safeNext, userIdFromConfirmToken, type User } from "@/lib/accounts";
import { logAccount } from "@/lib/account-log";
import { originMatchesHost } from "@/lib/admin";
import { createLimiter } from "@/lib/contact";
import { cleanCode, codeFits, codeWaits } from "@/lib/email-code";
import { exclusive, loadState, saveState } from "@/lib/store";
import { accountIdOf } from "@/lib/teams";
import { canConfirm, sendEmailCode } from "../lib/confirm-email";
import { sendCreatedEmail } from "../lib/created-email";
import { asyncHandler, sendJson } from "../lib/respond";
import { welcomeNext } from "../lib/signup-flag";
import { finishSignIn } from "../lib/two-step-signin";
import { currentUser } from "./auth";

/**
 * Confirming an email with the code sent to it (/signin/confirm). It is for whoever is half-way through signing up or
 * in, or else for whoever is signed in.
 *   GET  /api/auth/email-code        { email, sent, signedIn, confirmed }: whose, and whether a code is waiting
 *   POST /api/auth/email-code        { code, next? }: confirms it and, when half-way, signs in
 *   POST /api/auth/email-code/send   emails a new one
 */
export const emailCodeRouter = Router();

const json = express.json({ limit: "4kb" });
const perSender = createLimiter(30, 10 * 60 * 1000);
const sendsPerSender = createLimiter(10, 10 * 60 * 1000);

async function personOf(req: Request): Promise<{ user: User; halfway: boolean } | null> {
  const id = userIdFromConfirmToken(cookieFrom(req.headers.cookie, CONFIRM_COOKIE));
  const user = id ? (await loadState()).users?.find((item) => item.id === id) : undefined;
  if (user) return { user, halfway: true };
  const signedIn = await currentUser(req);
  return signedIn ? { user: signedIn, halfway: false } : null;
}

const EXPIRED = { ok: false, code: "expired", error: "This took too long. Sign in again and we'll carry on from here." };
const fromThisSite = (req: Request) => originMatchesHost((name) => req.get(name) ?? null);
const FORBIDDEN = { ok: false, code: "forbidden", error: "Origin does not match this host." };

emailCodeRouter.get(
  "/api/auth/email-code",
  asyncHandler(async (req, res) => {
    const person = await personOf(req);
    if (!person) return sendJson(res, EXPIRED, 401);
    const { user, halfway } = person;
    sendJson(res, {
      ok: true,
      email: user.email ?? null,
      confirmed: !user.emailUnverified,
      sent: codeWaits(user.emailCode),
      signedIn: !halfway,
      ready: canConfirm(),
    });
  }),
);

emailCodeRouter.post(
  "/api/auth/email-code/send",
  asyncHandler(async (req, res) => {
    if (!fromThisSite(req)) return sendJson(res, FORBIDDEN, 403);
    const person = await personOf(req);
    if (!person) return sendJson(res, EXPIRED, 401);
    if (!sendsPerSender(req.ip ?? "unknown")) return sendJson(res, { ok: false, code: "rate_limited", error: "Too many codes just now. Try again in 10 minutes." }, 429);
    const sent = await sendEmailCode(person.user.id);
    const status = sent.ok ? 200 : { rate_limited: 429, send_failed: 502, off: 503, gone: 409 }[sent.code];
    sendJson(res, sent, status);
  }),
);

emailCodeRouter.post(
  "/api/auth/email-code",
  json,
  asyncHandler(async (req, res) => {
    if (!fromThisSite(req)) return sendJson(res, FORBIDDEN, 403);
    const person = await personOf(req);
    const key = emailCodeKey();
    if (!person || !key) return sendJson(res, EXPIRED, 401);
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as { code?: unknown; next?: unknown };
    const code = cleanCode(body.code);
    if (!code) return sendJson(res, { ok: false, code: "invalid", error: "Type the 6 digits from the email." }, 400);
    if (!perSender(req.ip ?? "unknown")) return sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Wait a few minutes and try again." }, 429);

    const result = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === person.user.id);
      if (!user) return { code: "gone" as const };
      // Confirmed meanwhile, in another tab or with an email link. An email link takes the password away, and so this sign-in.
      if (!user.emailUnverified || !user.email) return { code: person.halfway ? ("gone" as const) : ("ok" as const), user };
      if (!codeWaits(user.emailCode)) return { code: "over" as const };
      if (!codeFits(key, { id: user.id, email: user.email }, user.emailCode, code)) {
        user.emailCode = { ...user.emailCode, tries: user.emailCode.tries + 1 };
        await saveState(state);
        return { code: codeWaits(user.emailCode) ? ("wrong" as const) : ("over" as const) };
      }
      const proven: User = { ...emailProven(user), ...(person.halfway ? { lastSignInAt: new Date().toISOString() } : {}) };
      state.users = (state.users ?? []).map((item) => (item.id === user.id ? proven : item));
      logAccount(state, { accountId: accountIdOf(state.users, user.id), actorId: user.id, kind: "profile_changed", detail: `${user.name} confirmed their email` });
      await saveState(state);
      return { code: "ok" as const, user: proven };
    });

    if (result.code === "wrong") return sendJson(res, { ok: false, code: "wrong", error: "That isn't the code we sent. Check the newest email from us and try again." }, 400);
    if (result.code === "over") return sendJson(res, { ok: false, code: "over", error: "That code no longer works. Get a new one below." }, 410);
    const next = safeNext(body.next);
    if (!person.halfway && result.code === "ok") return sendJson(res, { ok: true, next });
    res.append("Set-Cookie", confirmCookie("", 0));
    if (result.code !== "ok" || !result.user) return sendJson(res, EXPIRED, 401);
    const done = finishSignIn(res, result.user, next);
    if (!done) return sendJson(res, { ok: false, code: "not_ready", error: "Sign-in isn't set up on this server yet." }, 503);
    welcomeNext(res, sendCreatedEmail({ email: result.user.email, name: result.user.name }));
    sendJson(res, { ok: true, next: done.next });
  }),
);

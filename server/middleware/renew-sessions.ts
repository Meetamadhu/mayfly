import type { RequestHandler } from "express";
import { cookieFrom, renewUserSession, USER_COOKIE, USER_SESSION_SECONDS, userCookie } from "@/lib/accounts";
import { renewAdminSession, SESSION_MAX_AGE, sessionCookie } from "@/lib/admin";

/**
 * Sign-ins end after 30 minutes without use. Each request from a signed-in browser pushes that limit back
 * (at most once a minute), so an open, active session stays signed in and an abandoned one does not.
 * A route that sets its own cookie (sign-in, sign-out) replaces these.
 */
export const renewSessions: RequestHandler = (req, res, next) => {
  const cookies: string[] = [];
  const user = renewUserSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  if (user) cookies.push(userCookie(user, USER_SESSION_SECONDS));
  const admin = renewAdminSession((name) => req.get(name) ?? null);
  if (admin) cookies.push(sessionCookie(admin, SESSION_MAX_AGE));
  if (cookies.length) res.setHeader("Set-Cookie", cookies);
  next();
};

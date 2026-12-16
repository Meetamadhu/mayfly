import type { Response } from "express";
import { issueTwoStepToken, issueUserSession, safeNext, twoStepCookie, TWO_STEP_SECONDS, userCookie, USER_SESSION_SECONDS, type User } from "@/lib/accounts";

/**
 * The last step of every client sign-in (password, email link, GitHub, reset link). Without two-step sign-in it
 * signs the browser in. With it on, the browser gets only a short half-way cookie and is sent to /signin/code for
 * the code; nothing that signs in is set yet.
 *
 * Returns where to go next, or null when sign-in isn't set up on this server.
 */
export function finishSignIn(res: Response, user: Pick<User, "id" | "twoStep">, next: string): { next: string; twoStep: boolean } | null {
  const target = safeNext(next);
  if (user.twoStep) {
    const token = issueTwoStepToken(user.id);
    if (!token) return null;
    res.append("Set-Cookie", twoStepCookie(token, TWO_STEP_SECONDS));
    // Make sure no older full sign-in for someone else lingers in this browser while the code is asked for.
    res.append("Set-Cookie", userCookie("", 0));
    return { next: `/signin/code?next=${encodeURIComponent(target)}`, twoStep: true };
  }
  const session = issueUserSession(user.id);
  if (!session) return null;
  res.append("Set-Cookie", userCookie(session, USER_SESSION_SECONDS));
  return { next: target, twoStep: false };
}

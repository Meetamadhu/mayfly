import type { Response } from "express";
import { SIGNUP_FLAG_COOKIE, type SignupMethod } from "@/lib/analytics-events";
import { WELCOME_COOKIE } from "@/lib/signup-handoff";

/**
 * Marks this browser as having just created an account: for GA4's sign_up on the next page (SignupTracker) and, when
 * the new account is already signed in, for the welcome (WelcomeDialog). Invited accounts are welcomed on the sign-in page
 * instead, and password accounts there or once their emailed code is typed (email-code.ts). `mailed`: a confirmation email is on its way, so the welcome says so.
 */
export function flagNewAccount(res: Response, method: SignupMethod, mailed = false) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append("Set-Cookie", `${SIGNUP_FLAG_COOKIE}=${method}; SameSite=Lax; Path=/; Max-Age=600${secure}`);
  if (method !== "password" && method !== "invite") welcomeNext(res, mailed);
}

/** The next page opens with the welcome. */
export function welcomeNext(res: Response, mailed = false) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append("Set-Cookie", `${WELCOME_COOKIE}=${mailed ? "mailed" : "1"}; SameSite=Lax; Path=/; Max-Age=600${secure}`);
}

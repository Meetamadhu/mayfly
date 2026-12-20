import type { Response } from "express";
import { SIGNUP_FLAG_COOKIE, type SignupMethod } from "@/lib/analytics-events";

/** Marks this browser as having just created an account, for GA4's sign_up on the next page (SignupTracker). */
export function flagNewAccount(res: Response, method: SignupMethod) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append("Set-Cookie", `${SIGNUP_FLAG_COOKIE}=${method}; SameSite=Lax; Path=/; Max-Age=600${secure}`);
}

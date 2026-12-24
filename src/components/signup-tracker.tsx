"use client";

import { useEffect } from "react";
import { SIGNUP_FLAG_COOKIE, SIGNUP_METHODS, trackEvent, type SignupMethod } from "@/lib/analytics-events";

const WAIT_MS = 10_000;
const STEP_MS = 250;

function clearFlag() {
  document.cookie = `${SIGNUP_FLAG_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/**
 * Sends GA4's sign_up once, on the first page after a new account is made. The server leaves a one-time cookie
 * with the method (password, GitHub, Google, email link or team invite); this deletes it as soon as the event is sent, so
 * a refresh doesn't send it again. The Google tag loads after the page, so this waits a few seconds for it.
 */
export function SignupTracker() {
  useEffect(() => {
    const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${SIGNUP_FLAG_COOKIE}=([a-z]+)`));
    const method = match?.[1] as SignupMethod | undefined;
    if (!method) return;
    if (!SIGNUP_METHODS.includes(method)) {
      clearFlag();
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (typeof window.gtag === "function") {
        clearFlag();
        trackEvent("sign_up", { method });
        window.clearInterval(timer);
      } else if (Date.now() - started > WAIT_MS) {
        // No Google tag on this site (GA_MEASUREMENT_ID unset): nothing to send.
        clearFlag();
        window.clearInterval(timer);
      }
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}

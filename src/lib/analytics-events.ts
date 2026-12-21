/**
 * Google Analytics 4 events, sent only when the Google tag is on the page (GA_MEASUREMENT_ID, see site-analytics.ts).
 * Events never carry personal data: no email, name or user id.
 */

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export type SignupMethod = "password" | "github" | "email" | "invite";

/** What POST /api/billing/verify returns for a confirmed payment: the Razorpay order id and rupees paid. */
export type Purchase = { transactionId: string; value: number };

/**
 * Set by the server when an account is created, read once by SignupTracker on the next page and then deleted. Not
 * HttpOnly, because the page has to read it; it holds only the sign-up method.
 */
export const SIGNUP_FLAG_COOKIE = "mayfly_signed_up";
export const SIGNUP_METHODS: readonly SignupMethod[] = ["password", "github", "email", "invite"];

const PURCHASES_KEY = "mayfly-ga-purchases";

/**
 * Set in a browser once someone signs in as admin there. The Google tag then sends traffic_type "internal", so GA4's
 * Internal Traffic data filter leaves the owner's own visits and tests out of reports. localhost always counts.
 */
export const INTERNAL_TRAFFIC_KEY = "mayfly-internal-traffic";

export function markInternalTraffic() {
  try {
    window.localStorage.setItem(INTERNAL_TRAFFIC_KEY, "1");
  } catch {
    // No storage: this visit still counts in GA.
  }
  if (typeof window.gtag === "function") window.gtag("set", { traffic_type: "internal" });
}

export function trackEvent(name: string, params?: Record<string, unknown>) {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return;
  window.gtag("event", name, params ?? {});
}

/** One purchase event per Razorpay order in this browser, even if the confirmation runs again. */
export function trackPurchase(transactionId: string, value: number) {
  if (typeof window === "undefined" || typeof window.gtag !== "function" || !transactionId || !(value > 0)) return;
  let seen: string[] = [];
  try {
    const stored = JSON.parse(window.localStorage.getItem(PURCHASES_KEY) ?? "[]");
    if (Array.isArray(stored)) seen = stored.filter((id): id is string => typeof id === "string");
  } catch {
    // No storage (private mode): send it; the page only confirms an order once anyway.
  }
  if (seen.includes(transactionId)) return;
  trackEvent("purchase", { transaction_id: transactionId, value, currency: "INR", items: [{ item_name: "Mayfly credit" }] });
  try {
    window.localStorage.setItem(PURCHASES_KEY, JSON.stringify([...seen, transactionId].slice(-50)));
  } catch {
    // Ignore: see above.
  }
}

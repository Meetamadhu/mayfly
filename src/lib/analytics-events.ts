/**
 * Google Analytics 4 events, sent only when the Google tag is on the page (GA_MEASUREMENT_ID, see site-analytics.ts).
 * Events never carry personal data: no email, name or user id.
 */

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    mayflyGaId?: string;
  }
}

export type SignupMethod = "password" | "github" | "google" | "email" | "invite";

/** What POST /api/billing/verify returns for a confirmed payment: the Razorpay order id and rupees paid. */
export type Purchase = { transactionId: string; value: number };

/**
 * Set by the server when an account is created, read once by SignupTracker on the next page and then deleted. Not
 * HttpOnly, because the page has to read it; it holds only the sign-up method.
 */
export const SIGNUP_FLAG_COOKIE = "mayfly_signed_up";
export const SIGNUP_METHODS: readonly SignupMethod[] = ["password", "github", "google", "email", "invite"];

const PURCHASES_KEY = "mayfly-ga-purchases";

/**
 * Set in a browser once someone signs in as admin there, or opens any page with ?internal=1 (?internal=0 clears it).
 * Google Analytics is then switched off in that browser, so the team's own visits never reach the reports. localhost
 * is always off. Each address and each browser keeps its own mark.
 */
export const INTERNAL_TRAFFIC_KEY = "mayfly-internal-traffic";

/**
 * The inline script that starts Google Analytics. The switch-off has to be set before "config", which sends the first
 * page view. ?internal is taken out of the address afterwards, so a copied link doesn't mark someone else's browser.
 */
export function gaConfigScript(gaId: string) {
  return `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}(function(){var k="${INTERNAL_TRAFFIC_KEY}",off=/^(localhost|127\\.0\\.0\\.1)$/.test(location.hostname);try{var u=new URL(location.href),v=u.searchParams.get("internal");if(v==="1")localStorage.setItem(k,"1");if(v==="0")localStorage.removeItem(k);if(v==="1"||v==="0"){u.searchParams.delete("internal");history.replaceState(history.state,"",u.pathname+u.search+u.hash)}off=off||localStorage.getItem(k)==="1"}catch(e){}window.mayflyGaId="${gaId}";if(off)window["ga-disable-${gaId}"]=true})();gtag("js",new Date());gtag("config","${gaId}");`;
}

export function markInternalTraffic() {
  try {
    window.localStorage.setItem(INTERNAL_TRAFFIC_KEY, "1");
  } catch {
    // No storage: only this page load is left out.
  }
  if (window.mayflyGaId) (window as unknown as Record<string, unknown>)[`ga-disable-${window.mayflyGaId}`] = true;
}

/**
 * True in the team's own browsers, for Mayfly's own counting (visit-tracker.tsx). The same rules as the Google script
 * above, which is only on the page when GA_MEASUREMENT_ID is set.
 */
export function isInternalTraffic() {
  if (/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) return true;
  try {
    const asked = new URLSearchParams(window.location.search).get("internal");
    if (asked === "1") window.localStorage.setItem(INTERNAL_TRAFFIC_KEY, "1");
    if (asked === "0") window.localStorage.removeItem(INTERNAL_TRAFFIC_KEY);
    return window.localStorage.getItem(INTERNAL_TRAFFIC_KEY) === "1";
  } catch {
    return false;
  }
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

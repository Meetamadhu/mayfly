import { useSyncExternalStore } from "react";

/** The sections of Admin → Payments, in order. The first four are parts of /admin?tab=money; the rest are pages of their own. */
export const PAYMENTS_MENU = [
  { id: "revenue", label: "Revenue", group: "Payments", icon: "rupee", href: "/admin?tab=money#revenue" },
  { id: "recent", label: "Recent payments", group: "Payments", icon: "receipt", href: "/admin?tab=money#pm-title" },
  { id: "promo-codes", label: "Promo codes", group: "Payments", icon: "tag", href: "/admin?tab=money#promo-codes" },
  { id: "invoices", label: "Invoices", group: "Payments", icon: "file", href: "/admin?tab=money#invoices" },
  { id: "billing", label: "Server billing", group: "This server", icon: "card", href: "/billing" },
  { id: "cost", label: "Cost", group: "This server", icon: "pulse", href: "/cost" },
] as const;

export type PaymentsPart = (typeof PAYMENTS_MENU)[number]["id"];

/** Which section an address shows. Links written before the menu (#promo-codes, /payments) still open the right one. */
export function paymentsPartFrom(path: string, hash: string): PaymentsPart {
  if (path === "/billing") return "billing";
  if (path === "/cost") return "cost";
  if (path === "/payments" || hash === "#pm-title") return "recent";
  if (hash.startsWith("#promo-codes")) return "promo-codes";
  if (hash.startsWith("#invoices")) return "invoices";
  return "revenue";
}

const PART_EVENT = "mayfly:payments-part";

/** Shows another part of /admin?tab=money without loading the page again. */
export function showPaymentsPart(href: string) {
  history.replaceState(null, "", href);
  window.dispatchEvent(new Event(PART_EVENT));
}

function watch(changed: () => void) {
  const events = ["hashchange", "popstate", PART_EVENT];
  for (const name of events) window.addEventListener(name, changed);
  return () => {
    for (const name of events) window.removeEventListener(name, changed);
  };
}

export function usePaymentsPart() {
  return useSyncExternalStore(watch, () => paymentsPartFrom(window.location.pathname, window.location.hash), (): PaymentsPart => "revenue");
}

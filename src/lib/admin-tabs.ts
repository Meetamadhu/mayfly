/** The sections of the /admin page, picked by ?tab=. */
export type AdminPageTab = "dashboard" | "previews" | "people" | "money" | "settings";

const TABS: AdminPageTab[] = ["dashboard", "previews", "people", "money", "settings"];

/**
 * Which section an address belongs to. Old links still work: /admin?tab=people#invoices opens Payments,
 * /admin#accounts opens Accounts, and coming back from a preview (?from=preview) opens Previews.
 */
export function adminTabFrom(search: string, hash: string, path = ""): AdminPageTab {
  if (path.startsWith("/admin/accounts/")) return "people";
  const params = new URLSearchParams(search);
  const tab = params.get("tab") as AdminPageTab | null;
  if ((!tab || tab === "people") && /^#(revenue|promo-codes|invoices)/.test(hash)) return "money";
  if (tab && TABS.includes(tab)) return tab;
  if (/^#(accounts|account-activity|deleted-accounts)/.test(hash) || params.has("accounts")) return "people";
  if (/^#(setup-check|two-step|backups)/.test(hash)) return "settings";
  if (hash === "#simulator" || params.get("from") === "preview") return "previews";
  return "dashboard";
}

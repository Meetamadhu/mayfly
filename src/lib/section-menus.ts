import { useSyncExternalStore } from "react";
import type { AdminIconName } from "@/components/admin-frame";
import { adminTabFrom } from "@/lib/admin-tabs";

/**
 * The menus inside Payments, Accounts, Messages and Settings in the admin. A link to the page that is already open shows
 * its part in place; the others open as pages. (Content has its own: content-menu.ts.)
 */
export type MenuSection = "payments" | "accounts" | "messages" | "settings";
export type SectionMenuItem = { id: string; label: string; group: string; icon: AdminIconName; href: string };

export const SECTION_MENUS: Record<MenuSection, SectionMenuItem[]> = {
  payments: [
    { id: "revenue", label: "Revenue", group: "Payments", icon: "rupee", href: "/admin?tab=money#revenue" },
    { id: "recent", label: "Recent payments", group: "Payments", icon: "receipt", href: "/admin?tab=money#pm-title" },
    { id: "promo-codes", label: "Promo codes", group: "Payments", icon: "tag", href: "/admin?tab=money#promo-codes" },
    { id: "invoices", label: "Invoices", group: "Payments", icon: "file", href: "/admin?tab=money#invoices" },
    { id: "billing", label: "Server billing", group: "This server", icon: "card", href: "/billing" },
    { id: "cost", label: "Cost", group: "This server", icon: "pulse", href: "/cost" },
  ],
  // The ids of the first eight are the filters of the accounts list (accounts-panel.tsx).
  accounts: [
    { id: "all", label: "All accounts", group: "Accounts", icon: "users", href: "/admin?tab=people" },
    { id: "clients", label: "Clients", group: "Accounts", icon: "user", href: "/admin?tab=people&accounts=clients" },
    { id: "members", label: "Team members", group: "Accounts", icon: "layers", href: "/admin?tab=people&accounts=members" },
    { id: "low", label: "Low or no credit", group: "Show only", icon: "alert", href: "/admin?tab=people&accounts=low" },
    { id: "paused", label: "Paused", group: "Show only", icon: "moon", href: "/admin?tab=people&accounts=paused" },
    { id: "unused", label: "Never signed in", group: "Show only", icon: "clock", href: "/admin?tab=people&accounts=unused" },
    { id: "payg", label: "Pay as you go", group: "Show only", icon: "rupee", href: "/admin?tab=people&accounts=payg" },
    { id: "sandbox", label: "Sandbox", group: "Show only", icon: "box", href: "/admin?tab=people&accounts=sandbox" },
    { id: "repositories", label: "Repositories", group: "More", icon: "branch", href: "/admin?tab=people#repositories" },
    { id: "deleted", label: "Deleted", group: "More", icon: "x", href: "/admin?tab=people#deleted-accounts" },
    { id: "activity", label: "Activity", group: "More", icon: "pulse", href: "/admin?tab=people#account-activity" },
  ],
  messages: [
    { id: "all", label: "All messages", group: "Inbox", icon: "inbox", href: "/messages" },
    { id: "unread", label: "Unread", group: "Inbox", icon: "mail", href: "/messages#unread" },
    { id: "chat", label: "Live chat", group: "Inbox", icon: "chat", href: "/messages#chat" },
    { id: "contact", label: "Contact us", group: "Sent from", icon: "phone", href: "/messages#contact" },
    { id: "feedback", label: "Feedback", group: "Sent from", icon: "quote", href: "/messages#feedback" },
  ],
  settings: [
    { id: "setup-check", label: "Setup check", group: "This server", icon: "ok", href: "/admin?tab=settings#setup-check" },
    { id: "two-step", label: "Two-step sign-in", group: "This server", icon: "shield", href: "/admin?tab=settings#two-step" },
    { id: "backups", label: "Backups", group: "This server", icon: "db", href: "/admin?tab=settings#backups" },
    { id: "previews", label: "Preview settings", group: "Previews", icon: "sliders", href: "/preview-settings" },
    { id: "comments", label: "PR comments", group: "Previews", icon: "quote", href: "/pr-comments" },
  ],
};

/** Which part an address shows. Links written before these menus (#promo-codes, ?accounts=low, /payments) still open the right one. */
export function sectionPartFrom(section: MenuSection, path: string, search: string, hash: string): string {
  const at = hash.slice(1);
  if (section === "payments") {
    if (path === "/billing") return "billing";
    if (path === "/cost") return "cost";
    if (path === "/payments" || at === "pm-title") return "recent";
    return at.startsWith("promo-codes") ? "promo-codes" : at.startsWith("invoices") ? "invoices" : "revenue";
  }
  if (section === "accounts") {
    if (at === "account-activity") return "activity";
    if (at === "repositories") return "repositories";
    if (at === "deleted-accounts") return "deleted";
    const filter = new URLSearchParams(search).get("accounts");
    return SECTION_MENUS.accounts.slice(0, 8).some((item) => item.id === filter) ? filter! : "all";
  }
  if (section === "messages") return ["unread", "chat", "contact", "feedback"].includes(at) ? at : "all";
  if (path === "/preview-settings") return "previews";
  if (path === "/pr-comments") return "comments";
  return at === "two-step" || at === "backups" ? at : "setup-check";
}

const PART_EVENT = "mayfly:section-part";

/** True when `href` is a part of the page that is open now. */
export function isPartOfThisPage(href: string) {
  const to = new URL(href, window.location.href);
  const { pathname, search, hash } = window.location;
  if (to.pathname !== pathname) return false;
  return pathname === "/messages" || (pathname === "/admin" && adminTabFrom(to.search, to.hash) === adminTabFrom(search, hash));
}

/** Shows another part of the open page without loading it again. */
export function showPart(href: string) {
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

/** The part of a section the address asks for. */
export function useSectionPart(section: MenuSection) {
  return useSyncExternalStore(
    watch,
    () => sectionPartFrom(section, window.location.pathname, window.location.search, window.location.hash),
    () => SECTION_MENUS[section][0].id,
  );
}

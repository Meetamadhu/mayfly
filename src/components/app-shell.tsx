"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { MayflyMark } from "@/components/admin-header";
import { AdminChatWidget } from "@/components/admin-chat-widget";
import { ChatWidget } from "@/components/chat-widget";
import { AdminFrame, type AdminSection } from "@/components/admin-frame";
import { useAdminKnown } from "@/components/admin-known";
import { adminTabFrom, type AdminPageTab } from "@/lib/admin-tabs";
import { useSiteLabels } from "@/components/site-labels";
import { AppOnboarding, SHOW_INTRO_EVENT } from "@/components/app-onboarding";
import { CommandPalette, defaultPaletteCommands } from "@/components/command-palette";
import { ThemeToggle } from "@/components/theme-toggle";
import { InstallSheet } from "@/components/install-sheet";
import { AppFooter, FooterSignedInContext, LandingFooter, SiteHeader } from "@/components/landing";
import { markInternalTraffic } from "@/lib/analytics-events";
import { noteTabBack, noteTabLeaving, noteTabOpen, reopenedAfterClose, TAB_PING_MS } from "@/lib/tab-session";

/** Dispatched when the command palette asks to open New preview (the Previews page listens). */
export const NEW_PREVIEW_EVENT = "mayfly-new-preview";

export type AppPage = "home" | "dashboard" | "activity" | "cost" | "pricing" | "policies" | "settings" | "comments" | "admin" | "announcements" | "analytics" | "ops" | "messages" | "billing" | "payments" | "contact" | "signin" | "team" | "join" | "password" | "feedback" | "docs" | "repos" | "website" | "about" | "services" | "blog" | "careers" | "clients" | "testimonials" | "faq" | "legal" | "app" | "notfound" | "error" | "unsubscribe";

/**
 * Every page, for the phone menu and the command palette. The desktop sidebar shows only the app's own pages
 * (`side`): Home, Pricing and Contact us are the website's (logo, footer and Billing link to them), and the admin
 * pages are tabs under one Admin link (see AdminTabs).
 */
const NAV: { id: AppPage; href: string; label: string; group: "workspace" | "account" | "admin"; side?: boolean }[] = [
  { id: "home", href: "/", label: "Home", group: "workspace" },
  { id: "dashboard", href: "/board", label: "Previews", group: "workspace", side: true },
  { id: "activity", href: "/activity", label: "Activity", group: "workspace", side: true },
  { id: "cost", href: "/cost", label: "Cost", group: "workspace", side: true },
  { id: "pricing", href: "/pricing", label: "Pricing", group: "workspace" },
  { id: "docs", href: "/docs", label: "Docs", group: "workspace", side: true },
  { id: "contact", href: "/contact", label: "Contact us", group: "workspace" },
  { id: "password", href: "/account", label: "Profile", group: "account", side: true },
  { id: "billing", href: "/billing", label: "Billing", group: "account", side: true },
  { id: "repos", href: "/repositories", label: "Repositories", group: "account", side: true },
  { id: "team", href: "/team", label: "Team", group: "account", side: true },
  { id: "website", href: "/admin/website", label: "Content", group: "account", side: true },
  { id: "admin", href: "/admin", label: "Admin", group: "admin", side: true },
  { id: "payments", href: "/payments", label: "Payments", group: "admin" },
  { id: "announcements", href: "/admin/announcements", label: "Announcements", group: "admin" },
  { id: "analytics", href: "/admin/analytics", label: "Analytics", group: "admin" },
  { id: "ops", href: "/ops", label: "Health & ops", group: "admin" },
  { id: "policies", href: "/policies", label: "Lifetime rules", group: "admin" },
  { id: "settings", href: "/preview-settings", label: "Preview settings", group: "admin" },
  { id: "comments", href: "/pr-comments", label: "PR comments", group: "admin" },
  { id: "messages", href: "/messages", label: "Messages", group: "admin" },
];

const WEBSITE_PAGES: AppPage[] = ["home", "pricing", "contact", "about", "services", "blog", "careers", "clients", "testimonials", "faq", "legal", "app", "signin", "notfound", "error", "docs", "unsubscribe"];
/** The header menu marks the website page you're on when the shell is not on a public page (Docs uses its own path). */
const SITE_PATHS: Partial<Record<AppPage, string>> = { home: "/", services: "/services", about: "/about", blog: "/blog", docs: "/docs" };

/** Pages that are part of Admin: the sidebar's Admin link is current on all of them, and they show AdminTabs. */
const ADMIN_PAGES: AppPage[] = ["admin", "payments", "announcements", "analytics", "ops", "policies", "settings", "comments", "messages"];

type AdminTab = AdminPageTab;
/**
 * The shared shell's Admin links and tabs. The admin gets AdminFrame instead, in browsers and in the Android app, except on
 * a client's own pages (Profile, Team, Repositories). The same places in the same order as the sidebar in admin-frame.tsx.
 */
const ADMIN_TABS: { id: AdminTab | "messages" | "announcements" | "analytics" | "health" | "rules" | "website"; label: string; href: string; pages: AppPage[]; icon: AppPage }[] = [
  { id: "dashboard", label: "Dashboard", href: "/admin", pages: [], icon: "home" },
  { id: "previews", label: "Previews", href: "/admin?tab=previews", pages: [], icon: "admin" },
  { id: "people", label: "Accounts", href: "/admin?tab=people", pages: [], icon: "team" },
  { id: "money", label: "Payments", href: "/admin?tab=money", pages: ["payments"], icon: "payments" },
  { id: "messages", label: "Messages", href: "/messages", pages: ["messages"], icon: "messages" },
  { id: "announcements", label: "Announcements", href: "/admin/announcements", pages: ["announcements"], icon: "announcements" },
  { id: "analytics", label: "Analytics", href: "/admin/analytics", pages: ["analytics"], icon: "analytics" },
  { id: "health", label: "Health", href: "/ops", pages: ["ops"], icon: "ops" },
  { id: "rules", label: "Lifetime rules", href: "/policies", pages: ["policies"], icon: "policies" },
  { id: "website", label: "Content", href: "/admin/website", pages: ["website"], icon: "website" },
  { id: "settings", label: "Settings", href: "/admin?tab=settings", pages: ["settings", "comments"], icon: "settings" },
];
const TAB_TITLES: Record<AdminTab, string> = { dashboard: "Dashboard", previews: "Previews", people: "Accounts", money: "Payments", settings: "Settings" };

/** Where each admin page sits in the admin sidebar. */
const SECTIONS: Partial<Record<AppPage, AdminSection>> = { payments: "payments", messages: "messages", announcements: "announcements", analytics: "analytics", ops: "health", policies: "rules", settings: "settings", comments: "settings", website: "content", dashboard: "previews", activity: "previews", cost: "payments", billing: "payments" };
/** Workspace pages an admin also uses. They keep their own name and one-line description in the admin frame. */
const WORKSPACE_SUBS: Partial<Record<AppPage, string>> = {
  dashboard: "Every preview, with search and filters",
  activity: "What happened across every preview",
  cost: "Awake hours and what they cost",
  billing: "Credit, plan and payments",
};
const TAB_SECTIONS: Record<AdminTab, AdminSection> = { dashboard: "dashboard", previews: "previews", people: "accounts", money: "payments", settings: "settings" };
/** Pages the server only sends to a signed-in admin, so the admin frame can show before the session check returns. */
const GATED: AppPage[] = ["admin", "announcements", "analytics", "policies", "settings", "comments"];

/** The Admin tab the page belongs to (the Admin page itself says which by ?tab=). */
function currentAdminTab(active: AppPage, adminPageTab: AdminTab) {
  if (active === "admin") return adminPageTab;
  return ADMIN_TABS.find((item) => item.pages.includes(active))?.id ?? null;
}

/** The tabs across the top of every admin page in the Android app. */
function AdminTabs({ active, tab }: { active: AppPage; tab: AdminTab }) {
  const current = currentAdminTab(active, tab) ?? "dashboard";
  const pageTitle = active === "admin" ? TAB_TITLES[tab] : TITLES[active];
  return (
    <>
      {/* Phones: the page's name above its tabs (the page's own h1 stays for screen readers). */}
      <p className="adm-tabs-title" aria-hidden="true">
        {pageTitle}
      </p>
      <nav className="adm-tabs-nav" aria-label="Admin">
        {ADMIN_TABS.map((item) => (
          <a key={item.id} href={item.href} aria-current={item.id === current ? "page" : undefined}>
            {item.label}
          </a>
        ))}
      </nav>
    </>
  );
}

/** The app's bottom tabs. Everything else sits in the More sheet. */
const TABS: { id: AppPage; href: string; label: string }[] = [
  { id: "dashboard", href: "/board", label: "Previews" },
  { id: "cost", href: "/cost", label: "Cost" },
  { id: "activity", href: "/activity", label: "Activity" },
  { id: "billing", href: "/billing", label: "Billing" },
];
/** The same places as the sidebar: admin pages are tabs under Admin, and Home, Pricing and Contact are the website's. */
const MORE: AppPage[] = ["docs", "repos", "team", "admin"];

const TITLES: Record<AppPage, string> = {
  home: "Home",
  dashboard: "Previews",
  activity: "Activity",
  cost: "Cost",
  pricing: "Pricing",
  policies: "Lifetime rules",
  settings: "Preview settings",
  comments: "PR comments",
  admin: "Admin",
  announcements: "Announcements",
  analytics: "Analytics",
  ops: "Health & ops",
  messages: "Admin messages",
  billing: "Billing",
  payments: "Payments",
  contact: "Contact us",
  signin: "Sign in",
  team: "Team",
  repos: "Repositories",
  join: "Join a team",
  password: "Your account",
  feedback: "Send feedback",
  docs: "Docs",
  website: "Content",
  about: "About us",
  services: "Services",
  blog: "Blog",
  careers: "Careers",
  clients: "Clients and partners",
  testimonials: "Testimonials",
  faq: "FAQs",
  legal: "Legal",
  app: "App",
  notfound: "Page not found",
  error: "Something went wrong",
  unsubscribe: "Stop emails",
};

/** Signed-in browsers are signed out after this long without a click, key press, scroll or touch. */
const IDLE_MS = 30 * 60 * 1000;
/** Last activity, shared by every Mayfly tab in this browser so working in one tab keeps the others signed in. */
const ACTIVE_KEY = "mayfly-last-active";

function NavIcon({ page }: { page: AppPage }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (page) {
    case "home":
      return (
        <svg {...common}>
          <path d="M3.5 11 12 4l8.5 7" />
          <path d="M5.5 9.5V20h4.5v-5.5h4V20h4.5V9.5" />
        </svg>
      );
    case "dashboard":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.6" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" />
        </svg>
      );
    case "activity":
      return (
        <svg {...common}>
          <path d="M3 12h4l3-7 4 14 3-7h4" />
        </svg>
      );
    case "cost":
      return (
        <svg {...common}>
          <ellipse cx="12" cy="6" rx="7" ry="3" />
          <path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6" />
          <path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" />
        </svg>
      );
    case "pricing":
      return (
        <svg {...common}>
          <path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7a1 1 0 0 1 .7.3l8 8a1 1 0 0 1 0 1.4l-7.7 7.7a1 1 0 0 1-1.4 0l-8-8a1 1 0 0 1-.3-.7z" />
          <circle cx="8" cy="8" r="1.6" />
        </svg>
      );
    case "policies":
      return (
        <svg {...common}>
          <path d="M6.5 3h11M6.5 21h11" />
          <path d="M7.5 3v3.5c0 2 4.5 3.5 4.5 5.5s-4.5 3.5-4.5 5.5V21M16.5 3v3.5c0 2-4.5 3.5-4.5 5.5s4.5 3.5 4.5 5.5V21" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
          <circle cx="15" cy="6" r="2" />
          <circle cx="9" cy="12" r="2" />
          <circle cx="17" cy="18" r="2" />
        </svg>
      );
    case "billing":
      return (
        <svg {...common}>
          <rect x="3" y="5.5" width="18" height="13" rx="2" />
          <path d="M3 10h18M7 15h4" />
        </svg>
      );
    case "repos":
      return (
        <svg {...common}>
          <path d="M6 3v12" />
          <circle cx="6" cy="18" r="2.5" />
          <circle cx="18" cy="6" r="2.5" />
          <path d="M18 8.5a9 9 0 0 1-9 9" />
        </svg>
      );
    case "website":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
    case "password":
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      );
    case "team":
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="3" />
          <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
          <circle cx="17" cy="9" r="2.4" />
          <path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5" />
        </svg>
      );
    case "payments":
      return (
        <svg {...common}>
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
          <path d="M9 8h6M9 12h6M9 16h3" />
        </svg>
      );
    case "docs":
      return (
        <svg {...common}>
          <path d="M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2z" />
          <path d="M20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "contact":
      return (
        <svg {...common}>
          <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z" />
        </svg>
      );
    case "messages":
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3.5 6.5 12 13l8.5-6.5" />
        </svg>
      );
    case "comments":
      return (
        <svg {...common}>
          <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z" />
          <path d="M8 9h8M8 12h5" />
        </svg>
      );
    case "admin":
      return (
        <svg {...common}>
          <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );
    case "announcements":
      return (
        <svg {...common}>
          <path d="M4 10v4h3l9 5V5l-9 5zM19 9.5a4 4 0 0 1 0 5M7 14l1.5 6h3L10 15" />
        </svg>
      );
    case "analytics":
      return (
        <svg {...common}>
          <path d="M4 4v16h16M8.5 16v-4M13 16V8M17.5 16v-6" />
        </svg>
      );
    case "ops":
      return (
        <svg {...common}>
          <path d="M12 3v3M12 18v3M4.9 6.3l2.1 2.1M17 15.6l2.1 2.1M3 12h3M18 12h3M4.9 17.7l2.1-2.1M17 8.4l2.1-2.1" />
          <circle cx="12" cy="12" r="3.5" />
        </svg>
      );
  }
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="8.5" r="4" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0z" />
    </svg>
  );
}

/**
 * Top bar, right: one avatar button. Its menu has who you are, your account, feedback, and signing in or out, so the
 * top bar keeps its space for search and the page.
 */
export type SignedInUser = { name: string; email?: string; githubLogin?: string; avatarUrl?: string };

function AccountMenu({
  signedIn,
  onSignOut,
  user,
  onUserSignOut,
}: {
  signedIn: boolean;
  onSignOut: () => void;
  user: SignedInUser | null;
  onUserSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const initial = user ? (user.name.trim()[0] ?? "U").toUpperCase() : signedIn ? "A" : null;
  const who = user ? user.name : signedIn ? "Admin" : "Visitor";
  const sub = user ? (user.email ?? (user.githubLogin ? `@${user.githubLogin}` : "Signed in")) + (signedIn ? " · Admin" : "") : signedIn ? "Signed in" : "Not signed in";
  const avatar = user?.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={user.avatarUrl} referrerPolicy="no-referrer" alt="" width={36} height={36} className="board-avatar-img" />
  ) : (
    initial ?? <PersonIcon />
  );

  return (
    <div className="board-account" ref={ref}>
      <button
        type="button"
        className="board-avatar"
        data-signed-in={user || signedIn ? "true" : "false"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={user ? `Account: ${user.name}, signed in` : signedIn ? "Account: Admin, signed in" : "Account: visitor"}
        onClick={() => setOpen((value) => !value)}
      >
        {avatar}
      </button>
      {open ? (
        <div className="board-account-panel" role="dialog" aria-label="Account">
          <div className="board-account-who">
            <span className="board-avatar" data-signed-in={user || signedIn ? "true" : "false"} aria-hidden="true">
              {avatar}
            </span>
            <span>
              <strong>{who}</strong>
              <span>{sub}</span>
            </span>
          </div>
          {/* Website pages have no sidebar, so this is the admin's way back to the pages that do. */}
          {signedIn ? (
            <a className="board-account-item" href="/admin">
              Admin
            </a>
          ) : null}
          {user ? (
            <a className="board-account-item" href="/account">
              Your account
            </a>
          ) : null}
          {/* Feedback lands in the admin's own inbox, so only clients get the link. */}
          {user && !signedIn ? (
            <a className="board-account-item" href="/feedback">
              Send feedback
            </a>
          ) : null}
          {user ? (
            <button
              type="button"
              className="board-account-item"
              onClick={() => {
                setOpen(false);
                onUserSignOut();
              }}
            >
              Sign out
            </button>
          ) : (
            <a className="board-account-item board-account-primary" href={`/signin?next=${encodeURIComponent(typeof window === "undefined" ? "/board" : window.location.pathname)}`}>
              Sign in
            </a>
          )}
          {signedIn ? (
            <button
              type="button"
              className="board-account-item"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
            >
              {user ? "Sign out of admin" : "Sign out"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The one sidebar + top bar every Mayfly screen shares (Dashboard, Activity, Cost & savings, Lifetime rules, PR comments, Admin).
 *
 * `search`: pages that can filter pass a controlled search; elsewhere the box searches the Dashboard
 * (submitting goes to /board?q=…).
 */
type CreditAlertBody = {
  account: { level: "low" | "out"; credit: number; warnBelow: number; canAdd: boolean; owner?: string; server?: boolean } | null;
  lowClients?: number;
  /** The account reached its monthly spending limit. */
  limit?: { limit: number; spend: number; resumesOn: string; canChange: boolean } | null;
  /** Admins: repositories clients asked to connect, waiting for approval. */
  repoRequests?: number;
};

const CREDIT_ALERT_HIDDEN = "mayfly-credit-alert-hidden";
/** Billing dispatches this after a warning or spending limit is saved, so the banner drops the old amount. */
export const BILLING_CHANGED_EVENT = "mayfly-billing-changed";

function rupeesShort(amount: number) {
  const sign = amount < 0 ? "-" : "";
  const value = Math.abs(amount);
  const digits = Number.isInteger(value) ? 0 : 2;
  return `${sign}₹${value.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/**
 * Notices above the page. The account's own low or used-up credit shows on /billing only, red on
 * white; the spending limit and the admin's notices show on every page.
 * "Hide" lasts for this tab until the numbers change, and is kept apart for Billing, so hiding a notice elsewhere
 * doesn't hide a credit warning that wasn't there to see.
 */
function CreditBanner({ active, links = active !== "admin" }: { active: AppPage; links?: boolean }) {
  const onBilling = usePathname() === "/billing";
  const hiddenKey = onBilling ? `${CREDIT_ALERT_HIDDEN}-billing` : CREDIT_ALERT_HIDDEN;
  const [body, setBody] = useState<CreditAlertBody | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    try {
      setHidden(sessionStorage.getItem(hiddenKey));
    } catch {
      // Storage can be blocked; the banner just can't stay hidden.
    }
    function load() {
      void fetch("/api/billing/alert", { credentials: "include", cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((next: CreditAlertBody | null) => {
          if (!cancelled && next) setBody(next);
        })
        .catch(() => undefined);
    }
    load();
    const timer = window.setInterval(load, 5 * 60 * 1000);
    window.addEventListener(BILLING_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(BILLING_CHANGED_EVENT, load);
    };
  }, [hiddenKey]);

  if (!body || active === "signin" || active === "join") return null;
  const account = onBilling ? body.account : null;
  const clients = body.lowClients ?? 0;
  const limit = body.limit ?? null;
  const asked = body.repoRequests ?? 0;
  if (!account && clients === 0 && !limit && asked === 0) return null;
  const key = `${account ? `${account.level}:${Math.floor(account.credit)}:${account.warnBelow}` : "ok"}|${clients}|${limit ? limit.limit : 0}|${asked}`;
  if (hidden === key) return null;

  function hide() {
    setHidden(key);
    try {
      sessionStorage.setItem(hiddenKey, key);
    } catch {
      // Hidden for this page view only.
    }
  }

  const whose = account?.server ? "The server's" : account && !account.canAdd ? "Your team's" : "Your";
  return (
    <div className="credit-banner" role="status" data-credit={account ? "1" : undefined} data-level={limit ? "limit" : (account?.level ?? (clients > 0 ? "clients" : "requests"))}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3 2 20h20L12 3z" />
        <path d="M12 10v4M12 17h.01" />
      </svg>
      <p>
        {limit ? (
          <>
            <strong>This month&apos;s spending limit of {rupeesShort(limit.limit)} is reached</strong>, so previews are asleep until{" "}
            {new Date(`${limit.resumesOn}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" })}.
            {limit.canChange ? " Raise the limit on Billing to wake them." : " Your team owner can raise it."}{" "}
          </>
        ) : null}
        {account ? (
          account.level === "out" ? (
            <>
              <strong>{whose} credit has run out</strong> ({rupeesShort(account.credit)} left), so new Pay as you go previews can&apos;t
              start. Running previews carry on.
            </>
          ) : (
            <>
              <strong>{whose} credit is low:</strong> {rupeesShort(account.credit)} left (warning at {rupeesShort(account.warnBelow)}).
            </>
          )
        ) : null}
        {account && !account.canAdd ? <> Ask {account.owner ?? "your team owner"} to add credit.</> : null}
        {clients > 0 ? (
          <>
            {account ? " " : null}
            <strong>
              {clients} {clients === 1 ? "client is" : "clients are"} low on credit.
            </strong>
          </>
        ) : null}
        {asked > 0 ? (
          <>
            {account || clients > 0 ? " " : null}
            <strong>
              {asked} {asked === 1 ? "repository request is" : "repository requests are"} waiting for you.
            </strong>
          </>
        ) : null}
      </p>
      <span className="credit-banner-actions">
        {limit?.canChange && active !== "billing" ? (
          <a className="credit-banner-add" href="/billing#bl-limit-title">
            Change limit
          </a>
        ) : null}
        {asked > 0 && links ? (
          <a className="credit-banner-link" href="/admin?tab=people">
            Review
          </a>
        ) : null}
        {clients > 0 && links ? (
          <a className="credit-banner-link" href="/admin?tab=people&accounts=low">
            See accounts
          </a>
        ) : null}
        <button type="button" className="credit-banner-hide" onClick={hide} aria-label="Hide this warning">
          Hide
        </button>
      </span>
    </div>
  );
}

export function AppShell({
  active,
  children,
  githubConnected = false,
  search,
  onSignOut,
  crumb,
  previewCount,
  adminTab,
  footer,
  bare = false,
}: {
  /** Sign in, Create account and password pages: just the header, the form and the footer (no sidebar or search). */
  bare?: boolean;
  active: AppPage;
  /** Shown under the page, beside the sidebar. Every page gets the slim app footer unless it passes its own (or null). */
  footer?: ReactNode;
  children: ReactNode;
  githubConnected?: boolean;
  /** Shown before the page name in the top bar, e.g. the GitHub owner of the repositories. */
  crumb?: string;
  /** The number on the Previews item in the sidebar. */
  previewCount?: number;
  adminTab?: AdminTab;
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  onSignOut?: () => void | Promise<void>;
}) {
  const path = usePathname() || "/";
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [signedIn, setSignedIn] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);
  const adminKnown = useAdminKnown();
  const [user, setUser] = useState<SignedInUser | null>(null);
  /** An admin is looking at Mayfly as this client (read-only); admin pages are hidden meanwhile. */
  const [viewAs, setViewAs] = useState(false);
  /** The admin, or an account the admin gave a website role: shows the Website link (Admin → Website). */
  const [siteAccess, setSiteAccess] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  // On the Admin page, which of its tabs is open (?tab=), so the sidebar marks the right link.
  const adminPageTab: AdminTab = adminTab ?? "dashboard";
  const labels = useSiteLabels();
  const pageTitle = active === "admin" ? TAB_TITLES[adminPageTab] : active === "clients" || active === "testimonials" ? labels[active] : TITLES[active];
  const websitePage = WEBSITE_PAGES.includes(active);
  // The Android app (html[data-app="1"]) keeps its own compact bar, bottom tabs and one-line footer, except in the admin.
  const [appMode, setAppMode] = useState(false);
  useLayoutEffect(() => {
    setAppMode(document.documentElement.dataset.app === "1");
  }, []);
  const [moreOpen, setMoreOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [appSearchOpen, setAppSearchOpen] = useState(false);

  const paletteCommands = useMemo(
    () =>
      defaultPaletteCommands({
        signedIn,
        client: Boolean(user),
        theme,
        onTheme: chooseTheme,
        onNewPreview: signedIn
          ? () => {
              if (active === "dashboard") window.dispatchEvent(new Event(NEW_PREVIEW_EVENT));
              else window.location.assign("/board?new=1");
            }
          : undefined,
      }),
    // chooseTheme is stable enough for this render; theme/signedIn/user/active drive the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signedIn, user, theme, active],
  );

  function chooseTheme(next: "light" | "dark") {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("mayfly-theme", next);
    } catch {
      // Storage can be blocked; the choice still applies to this page.
    }
    setTheme(next);
  }

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { user?: SignedInUser; viewAs?: boolean; team?: { role?: string } } | null) => {
        if (cancelled) return;
        setUser(body?.user ?? null);
        setViewAs(body?.viewAs === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Sign out after 30 minutes without activity. Opening a page counts as activity; the server also ends
  // sessions nobody has used for 30 minutes (closed tab, sleeping phone).
  // Sign out when every Mayfly tab was closed and this one opened later (see tab-session.ts).
  useEffect(() => {
    if (!user && !signedIn) return;
    const admin = signedIn;
    if (reopenedAfterClose()) {
      void Promise.all([
        fetch("/api/auth/session", { method: "DELETE", credentials: "include" }).catch(() => undefined),
        admin ? fetch("/api/admin/session", { method: "DELETE", credentials: "include" }).catch(() => undefined) : undefined,
      ]).then(() => window.location.assign(admin && !user ? "/signin?tab=admin&closed=1" : "/signin?closed=1"));
      return;
    }
    const ping = () => noteTabOpen();
    const leave = () => noteTabLeaving();
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) noteTabBack();
    };
    ping();
    const timer = window.setInterval(ping, TAB_PING_MS);
    document.addEventListener("visibilitychange", ping);
    window.addEventListener("focus", ping);
    window.addEventListener("pageshow", back);
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
      window.removeEventListener("focus", ping);
      window.removeEventListener("pageshow", back);
      window.removeEventListener("pagehide", leave);
    };
  }, [user, signedIn]);

  useEffect(() => {
    if (!user && !signedIn) return;
    const admin = signedIn;
    let last = Date.now();
    let leaving = false;
    function store(value: number) {
      try {
        localStorage.setItem(ACTIVE_KEY, String(value));
      } catch {
        // Storage can be blocked; this tab still keeps its own time.
      }
    }
    function shared() {
      try {
        return Number(localStorage.getItem(ACTIVE_KEY)) || 0;
      } catch {
        return 0;
      }
    }
    store(last);
    function onActivity() {
      const now = Date.now();
      if (now - last < 15_000) return;
      last = now;
      store(now);
    }
    async function check() {
      if (leaving || Date.now() - Math.max(last, shared()) < IDLE_MS) return;
      leaving = true;
      await Promise.all([
        fetch("/api/auth/session", { method: "DELETE", credentials: "include" }).catch(() => undefined),
        admin ? fetch("/api/admin/session", { method: "DELETE", credentials: "include" }).catch(() => undefined) : undefined,
      ]);
      window.location.assign(admin && !user ? "/signin?tab=admin&idle=1" : "/signin?idle=1");
    }
    const events = ["pointerdown", "keydown", "scroll", "touchstart", "mousemove"] as const;
    events.forEach((name) => window.addEventListener(name, onActivity, { passive: true }));
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => void check(), 30_000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, onActivity));
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [user, signedIn]);

  async function userSignOut() {
    await fetch("/api/auth/session", { method: "DELETE", credentials: "include" }).catch(() => undefined);
    setUser(null);
    window.location.assign("/signin");
  }

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
      .then((res) => res.json())
      .then((body: { signedIn?: boolean }) => {
        if (body.signedIn) markInternalTraffic();
        if (!cancelled) setSignedIn(Boolean(body.signedIn));
      })
      .catch(() => {
        if (!cancelled) setSignedIn(false);
      })
      .finally(() => {
        if (!cancelled) setAdminChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function typingInField(target: EventTarget | null) {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    }
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !typingInField(event.target)) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "?" && !event.ctrlKey && !event.metaKey && !typingInField(event.target)) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMoreOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  useEffect(() => {
    if (!user && !signedIn) return;
    let cancelled = false;
    void fetch("/api/site/access", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { access?: string | null } | null) => {
        if (!cancelled) setSiteAccess(Boolean(body?.access));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user, signedIn]);

  // Billing shows once someone is signed in (a user or an admin); the Admin pages, Payments included, only for admins.
  const adminShown = signedIn && !viewAs;
  const visibleGroups = (["workspace", "account", "admin"] as const).filter(
    (group) => group === "workspace" || (group === "account" ? Boolean(user) || adminShown : adminShown),
  );

  // The desktop sidebar's links, apart from the Admin group's (ADMIN_TABS). The number of rows sets how tall each is, so they all fit.
  const sideLinks = NAV.filter(
    (item) => item.side && item.group !== "admin" && visibleGroups.includes(item.group) && ((item.id !== "team" && item.id !== "repos" && item.id !== "password") || Boolean(user)) && (item.id !== "website" || (siteAccess && !adminShown)),
  );
  const sideRows = sideLinks.length + (adminShown ? ADMIN_TABS.length : 0);

  // Public pages use the header menu only. The sidebar stays on the signed-in product.
  const websiteChrome = websitePage && !bare && !appMode;

  async function stopViewing() {
    await fetch("/api/admin/view-as", { method: "DELETE", credentials: "include" }).catch(() => undefined);
    window.location.assign("/admin?tab=people");
  }

  async function signOut() {
    if (onSignOut) {
      await onSignOut();
      return;
    }
    await fetch("/api/admin/session", { method: "DELETE", credentials: "include" });
    setSignedIn(false);
    window.location.assign("/signin?tab=admin");
  }

  const accountMenu = (
    <AccountMenu
      signedIn={adminShown}
      onSignOut={() => void signOut()}
      user={user}
      onUserSignOut={() => void (viewAs ? stopViewing() : userSignOut())}
    />
  );

  const sharedSearch = !search && (active === "activity" || active === "cost");
  // Phones and tablets: the app's pages go in the header's menu (one bar instead of a second pages bar).
  const menuPages = websiteChrome || bare ? undefined : (
    <nav className="site-menu-pages" aria-label="App pages">
      {NAV.filter((item) => item.side && visibleGroups.includes(item.group) && ((item.id !== "team" && item.id !== "repos" && item.id !== "password") || Boolean(user)) && (item.id !== "website" || siteAccess)).map((item) => (
        <a
          key={item.id}
          href={item.href}
          aria-current={item.id === active || (item.id === "admin" && ADMIN_PAGES.includes(active)) ? "page" : undefined}
        >
          {item.label}
        </a>
      ))}
    </nav>
  );

  const section = active === "admin" ? TAB_SECTIONS[adminPageTab] : SECTIONS[active];
  if (section && !bare && (adminShown || (!adminChecked && (adminKnown || GATED.includes(active))))) {
    const ownNav = section === "dashboard";
    return (
      <AdminFrame
        section={section}
        title={active === "dashboard" ? "Preview board" : active === "settings" || active === "comments" || active === "messages" || WORKSPACE_SUBS[active] ? TITLES[active] : undefined}
        sub={WORKSPACE_SUBS[active]}
        pageSearch={search}
        ownNav={ownNav}
        searchRef={searchRef}
        theme={theme}
        onTheme={chooseTheme}
        onSignOut={() => void signOut()}
        onCommands={() => setPaletteOpen(true)}
        user={user}
        onUserSignOut={() => void userSignOut()}
        githubConnected={githubConnected}
        banner={ownNav ? null : <CreditBanner active={active} links={!(active === "admin" && adminPageTab === "people" && path === "/admin")} />}
        corner={adminShown ? (chats) => <AdminChatWidget waiting={chats} onMessages={active === "messages"} /> : undefined}
        extras={
          <>
            <InstallSheet />
            <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={paletteCommands} />
          </>
        }
      >
        {children}
      </AdminFrame>
    );
  }

  return (
    <div className="app-frame" data-bare={bare ? "1" : undefined} data-site={websiteChrome ? "1" : undefined}>
    {/* The website's header, the same on every page; signed in, the account menu takes the place of Sign in. */}
    <SiteHeader
      offHome
      onContactPage={active === "contact"}
      pagePath={websitePage ? path : SITE_PATHS[active]}
      session={{ admin: adminShown, user: Boolean(user) }}
      account={adminShown || user ? accountMenu : undefined}
      theme={theme}
      onTheme={chooseTheme}
      menuPages={menuPages}
    />
    <div className="board-app" data-nav={navOpen ? "open" : "closed"} data-bare={bare ? "1" : undefined} data-site={websiteChrome ? "1" : undefined}>
      {websiteChrome || bare ? null : (
      <aside className="board-sidebar" aria-label="Mayfly">
        <div className="board-sidebar-brand">
          {/* The logo is in the site header; phones show the page name beside the pages button instead. */}
            <span className="board-sidebar-page">{pageTitle}</span>
          <button
            type="button"
            className="board-nav-toggle"
            aria-expanded={navOpen}
            aria-controls="board-side-nav"
            onClick={() => setNavOpen((open) => !open)}
          >
            Menu
          </button>
        </div>
        <nav id="board-side-nav" className="board-side-nav" aria-label="Pages" style={{ "--side-rows": sideRows } as CSSProperties}>
          {visibleGroups.map((group) => (
            <div key={group} className="board-side-group" data-group={group}>
              {group === "workspace" ? (
                <p className="board-side-heading">Workspace</p>
              ) : group === "account" ? (
                // Signed in: the person's name stands in for "Your account".
                user?.name.trim() ? (
                  <p className="board-side-heading board-side-name" title={user.name}>
                    <span aria-hidden="true">{[...user.name.trim()][0].toUpperCase()}</span>
                    <b>{user.name}</b>
                  </p>
                ) : (
                  <p className="board-side-heading">Your account</p>
                )
              ) : (
                <p className="board-side-heading">
                  <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="5" y="11" width="14" height="9" rx="2" />
                    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                  </svg>
                  Admin
                </p>
              )}
              {group === "admin"
                ? ADMIN_TABS.map((item) => (
                    <a key={item.id} href={item.href} aria-current={item.id === currentAdminTab(active, adminPageTab) ? "page" : undefined}>
                      <NavIcon page={item.icon} />
                      <span>{item.label}</span>
                    </a>
                  ))
                : null}
              {sideLinks.filter((item) => item.group === group).map((item) => (
                <a
                  key={item.id}
                  href={item.href}
                  aria-current={item.id === active || (item.id === "admin" && ADMIN_PAGES.includes(active)) ? "page" : undefined}
                >
                  <NavIcon page={item.id} />
                  <span>{item.label}</span>
                  {item.id === "dashboard" && typeof previewCount === "number" ? (
                    <span className="board-side-count" aria-label={`${previewCount} previews`}>
                      {previewCount}
                    </span>
                  ) : null}
                </a>
              ))}
            </div>
          ))}

          <div className="board-side-foot">
            {githubConnected && adminShown ? (
              <p className="board-github-note" title="GitHub token is configured">
                <span aria-hidden="true" /> GitHub connected
              </p>
            ) : null}
          </div>
        </nav>
      </aside>
      )}

      <div className="board-main">
        {/* The page's own bar (title and search) under the site header; one banner per page, so not a <header>. */}
        {bare || websiteChrome ? null : (
        <section className="board-topbar" aria-label="Page title and search" data-search={search ? "page" : sharedSearch ? "shared" : undefined}>
          {/* App only: a compact title in place of the website's search-first bar. */}
          <div className="app-title">
            <MayflyMark className="app-title-mark" />
            <span className="app-title-text" aria-hidden="true">{pageTitle}</span>
            <button
              type="button"
              className="app-title-search"
              aria-label="Search previews"
              aria-expanded={search ? appSearchOpen : undefined}
              onClick={() => {
                const inPage = document.querySelector<HTMLInputElement>(".pv-search input");
                if (inPage) {
                  inPage.scrollIntoView({ block: "center" });
                  inPage.focus();
                } else if (search) {
                  setAppSearchOpen((open) => !open);
                  window.setTimeout(() => searchRef.current?.focus(), 0);
                } else {
                  window.location.href = "/board?search=1";
                }
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" />
                <path d="m20 20-4.2-4.2" />
              </svg>
            </button>
          </div>
          <p className="board-crumb" data-large="1">
            {crumb ? (
              <>
                <span className="board-crumb-owner">{crumb}</span>
                <span className="board-crumb-sep" aria-hidden="true">/</span>
              </>
            ) : null}
            <span className="board-crumb-page">{pageTitle}</span>
          </p>
          {search ? (
            <label className="board-search board-search-top" data-app-open={appSearchOpen ? "1" : undefined}>
              <span className="visually-hidden">{search.placeholder}</span>
              <input
                ref={searchRef}
                type="search"
                value={search.value}
                onChange={(event) => search.onChange(event.target.value)}
                placeholder={search.placeholder}
              />
              <kbd className="board-search-kbd">Ctrl K</kbd>
            </label>
          ) : sharedSearch ? (
            <form className="board-search board-search-top board-search-shared" action="/board" method="get" role="search">
              <label className="visually-hidden" htmlFor="shell-search">
                Search previews by repo, branch or person
              </label>
              <input id="shell-search" ref={searchRef} type="search" name="q" placeholder="Search repo, branch or person" />
              <kbd className="board-search-kbd">Ctrl K</kbd>
            </form>
          ) : null}
        </section>
        )}

        {viewAs && user ? (
          <div className="view-as-bar" role="status">
            <span>
              You&apos;re viewing Mayfly as <strong>{user.name}</strong>
              {user.email ? ` (${user.email})` : ""}. Read-only: nothing you click changes their account.
            </span>
            <button type="button" onClick={() => void stopViewing()}>
              Stop viewing
            </button>
          </div>
        ) : null}
        <CreditBanner active={active} links={!(active === "admin" && adminPageTab === "people")} />
        <main className="board-content">
          {(ADMIN_PAGES.includes(active) || (active === "website" && adminShown)) && !bare ? <AdminTabs active={active} tab={adminPageTab} /> : null}
          {children}
        </main>
        {footer !== null && appMode ? (
          <div className="board-footer">
            <FooterSignedInContext.Provider value={signedIn || Boolean(user)}>
              {footer ?? <AppFooter />}
            </FooterSignedInContext.Provider>
          </div>
        ) : null}
      </div>

      {user && !viewAs && !bare ? <ChatWidget /> : null}

      {/* App only: website pages leave this bar out, so a logged-out visitor never sees Previews, Cost, Activity or Billing. */}
      {websiteChrome || bare ? null : (
      <nav className="app-tabbar" hidden={!appMode} aria-label="App pages">
        {TABS.map((tab) => (
          <a key={tab.id} href={tab.href} aria-current={tab.id === active ? "page" : undefined}>
            <NavIcon page={tab.id} />
            <span>{tab.label}</span>
          </a>
        ))}
        <button
          type="button"
          aria-expanded={moreOpen}
          aria-controls="app-more"
          data-current={MORE.includes(active) || ADMIN_PAGES.includes(active) ? "true" : undefined}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.9" />
            <circle cx="12" cy="12" r="1.9" />
            <circle cx="19" cy="12" r="1.9" />
          </svg>
          <span>More</span>
        </button>
      </nav>
      )}

      {appMode && moreOpen ? (
        <div className="app-sheet-backdrop" onClick={() => setMoreOpen(false)}>
          <div
            id="app-more"
            className="app-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="More"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="app-sheet-handle" aria-hidden="true" />
            <nav aria-label="More pages">
              {NAV.filter((item) => MORE.includes(item.id) && visibleGroups.includes(item.group) && ((item.id !== "team" && item.id !== "repos" && item.id !== "password") || Boolean(user)) && (item.id !== "website" || siteAccess)).map((item) => (
                <a key={item.id} href={item.href} aria-current={item.id === active ? "page" : undefined}>
                  <NavIcon page={item.id} />
                  <span>{item.label}</span>
                </a>
              ))}
            </nav>
            <div className="app-sheet-row">
              <span>Appearance</span>
              <ThemeToggle theme={theme} onChange={chooseTheme} />
            </div>
            <button
              type="button"
              className="app-sheet-link"
              onClick={() => {
                setMoreOpen(false);
                window.dispatchEvent(new Event(SHOW_INTRO_EVENT));
              }}
            >
              Show the intro again
            </button>
            {signedIn ? (
              <button
                type="button"
                className="app-sheet-link"
                onClick={() => {
                  setMoreOpen(false);
                  void signOut();
                }}
              >
                Sign out
              </button>
            ) : user ? (
              <button
                type="button"
                className="app-sheet-link"
                onClick={() => {
                  setMoreOpen(false);
                  void userSignOut();
                }}
              >
                Sign out
              </button>
            ) : (
              <>
                <a className="app-sheet-link" href={`/signin?next=${encodeURIComponent(window.location.pathname)}`}>
                  Sign in
                </a>
                <a className="app-sheet-link" href="/signin?tab=admin">
                  Admin sign-in
                </a>
              </>
            )}
          </div>
        </div>
      ) : null}

      <AppOnboarding onWebsite={websitePage} signedIn={signedIn || Boolean(user)} />
      <InstallSheet />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={paletteCommands} />
    </div>
    {/* The website's footer, full width under every page (the Android app keeps its one-line footer above). */}
    {footer !== null && !appMode ? (
      <div className="board-footer site-footer-wrap">
        <FooterSignedInContext.Provider value={signedIn || Boolean(user)}>
          {footer ?? <LandingFooter />}
        </FooterSignedInContext.Provider>
      </div>
    ) : null}
    </div>
  );
}

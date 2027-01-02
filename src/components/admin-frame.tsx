"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { MayflyMark } from "@/components/admin-header";
import type { AdminNav, SearchItem } from "@/lib/admin-dashboard";
import { CONTENT_MENU } from "@/lib/content-menu";
import { isPartOfThisPage, SECTION_MENUS, sectionPartFrom, showPart, useSectionPart, type MenuSection } from "@/lib/section-menus";
import { slideSection } from "@/lib/section-slide";

/** The admin area's frame: a thin bar of icons that slides open into the full menu, and a top bar with search, notifications and the account menu. */

const ICONS = {
  home: <path d="M3 11 12 3l9 8M5 9.5V20h14V9.5M10 20v-6h4v6" />,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  branch: <><circle cx="6" cy="5" r="2.5" /><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="8" r="2.5" /><path d="M6 7.5v9M18 10.5c0 4-6 4-12 6" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1M16 4.7a3.5 3.5 0 0 1 0 6.6M18.5 14.4A5 5 0 0 1 21.5 19v1" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></>,
  rupee: <path d="M6 4h12M6 9h12M6 14l8 7M6 14h3a5 5 0 0 0 0-10" />,
  receipt: <path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6M9 12h6" />,
  card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h3" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></>,
  pulse: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  chart: <path d="M4 4v16h16M8.5 16v-4M13 16V8M17.5 16v-6" />,
  megaphone: <path d="M4 10v4h3l9 5V5l-9 5zM19 9.5a4 4 0 0 1 0 5M7 14l1.5 6h3L10 15" />,
  chat: <path d="M4 5h16v11H11l-4 4v-4H4zM8 10.5h.01M12 10.5h.01M16 10.5h.01" />,
  timer: <path d="M6 3h12M6 21h12M7 3v3l5 6 5-6V3M7 21v-3l5-6 5 6v3" />,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  sliders: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  bell: <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2.2 2.2 0 0 0 4 0" />,
  chev: <path d="m6 9 6 6 6-6" />,
  next: <path d="m9 6 6 6-6 6" />,
  download: <path d="M12 4v11m-5-5 5 5 5-5M4 20h16" />,
  refresh: <path d="M20 12a8 8 0 1 1-2.3-5.7L20 8.5M20 4v4.5h-4.5" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z" />,
  alert: <path d="M10.3 4 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0zM12 9.5v4M12 17h.01" />,
  plus: <path d="M12 5v14M5 12h14" />,
  tag: <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM8 8h.01" />,
  db: <><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  ok: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  file: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />,
  layers: <path d="m12 3 9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5" />,
  play: <path d="M7 4.5v15l12-7.5z" />,
  build: <path d="M14 6.5 17.5 3l3.5 3.5L17.5 10zM15.5 8.5 4 20M9 4l3 3M4 9l3 3" />,
  open: <path d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9" />,
  pull: <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-3M14.5 3.5 12 6l2.5 2.5" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5h.01" /></>,
  box: <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  case: <path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />,
  pen: <path d="m4 20 1-4L16.5 4.5l3 3L8 19zM14 7l3 3" />,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4c-9 1-16-6-15-15z" />,
  quote: <path d="M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5" />,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.5h.01" /></>,
  shield: <path d="m12 3 7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4" />,
  inbox: <path d="m4 13 3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5" />,
  image: <><path d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4" /><circle cx="15" cy="9" r="1.3" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M16 7l3 3" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
};
export type AdminIconName = keyof typeof ICONS;

export function AdminIcon({ name }: { name: AdminIconName }) {
  return (
    <svg className="md-i" viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

export type AdminSection = "dashboard" | "previews" | "accounts" | "payments" | "messages" | "announcements" | "analytics" | "health" | "rules" | "content" | "settings";

/** `badge` shows beside the title. Only the admin sees this frame, so Content can say so without asking the server. */
const SECTIONS: { id: AdminSection; label: string; href: string; icon: AdminIconName; sub: string; badge?: string }[] = [
  { id: "dashboard", label: "Dashboard", href: "/admin", icon: "home", sub: "" },
  { id: "previews", label: "Previews", href: "/admin?tab=previews", icon: "grid", sub: "Every live preview on this server" },
  { id: "accounts", label: "Accounts", href: "/admin?tab=people", icon: "users", sub: "Clients, their credit and repositories" },
  { id: "payments", label: "Payments", href: "/admin?tab=money", icon: "receipt", sub: "Revenue, receipts, promo codes and invoices" },
  { id: "messages", label: "Messages", href: "/messages", icon: "mail", sub: "" },
  { id: "announcements", label: "Announcements", href: "/admin/announcements", icon: "megaphone", sub: "Write to your users by email or notification" },
  { id: "analytics", label: "Analytics", href: "/admin/analytics", icon: "chart", sub: "Website visits, sign-ups, errors and ratings" },
  { id: "health", label: "Health", href: "/ops", icon: "pulse", sub: "Server checks and audit log" },
  { id: "rules", label: "Lifetime rules", href: "/policies", icon: "timer", sub: "How long previews live and when they sleep" },
  { id: "content", label: "Content", href: "/admin/website", icon: "globe", sub: "Edit the public website. Saved changes go live straight away.", badge: "Admin: everything" },
  { id: "settings", label: "Settings", href: "/admin?tab=settings", icon: "sliders", sub: "Setup, security and backups" },
];

/** Up to this width the open menu slides over the page instead of moving it (the same width as in admin-dashboard.css). */
const SIDE_COVERS = "(max-width: 1100px)";
/** Phones have no thin bar: a Menu button in the top bar opens the menu. */
const NO_BAR = "(max-width: 700px)";
/** The sections that have a menu of their own. On phones it opens under the section, inside the admin menu. */
const MENUS: Partial<Record<AdminSection, { id: string; label: string; icon: AdminIconName; href: string }[]>> = {
  content: CONTENT_MENU.map((item) => ({ ...item, href: `/admin/website#${item.id}` })),
  ...SECTION_MENUS,
};
/** Up to this width those menus open inside the admin menu. Wider, they stand beside the page. */
const SUB_INSIDE = "(max-width: 760px)";
/** Where a page's own menu is icons only. Touch screens can't point at one to read its name, so they keep the words. */
const SUB_ICONS = "(min-width: 761px) and (hover: hover)";
const SIDE_KEY = "mayfly-admin-menu";
const SIDE_EVENT = "mayfly:admin-menu";

/** Whether the menu is open lives on <html>, where the script in layout.tsx puts it before the first paint. */
const sideIsOpen = () => document.documentElement.dataset.adminMenu === "open";
function showSide(open: boolean) {
  if (open) document.documentElement.dataset.adminMenu = "open";
  else delete document.documentElement.dataset.adminMenu;
  window.dispatchEvent(new Event(SIDE_EVENT));
}
/** Opens or closes the menu, and keeps it that way on the next pages. Where it covers the page, it isn't kept. */
function setSide(open: boolean) {
  if (!window.matchMedia(SIDE_COVERS).matches) {
    try {
      localStorage.setItem(SIDE_KEY, open ? "open" : "closed");
    } catch {
      // Storage is blocked: it still opens on this page.
    }
  }
  // It slides only when someone moves it, not when a page loads with it already out.
  document.documentElement.dataset.adminMenuSlides = "1";
  showSide(open);
}
function watchSide(changed: () => void) {
  const covers = window.matchMedia(SIDE_COVERS);
  const resized = () => {
    let kept = false;
    try {
      kept = localStorage.getItem(SIDE_KEY) === "open";
    } catch {
      // Storage is blocked.
    }
    showSide(kept && !covers.matches);
  };
  window.addEventListener(SIDE_EVENT, changed);
  covers.addEventListener("change", resized);
  return () => {
    window.removeEventListener(SIDE_EVENT, changed);
    covers.removeEventListener("change", resized);
  };
}

/** False on the server and in the first render, then whether the screen matches. */
function useMedia(query: string) {
  const watch = useCallback(
    (changed: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(watch, () => window.matchMedia(query).matches, () => false);
}

/** Pages dispatch this after changing something the sidebar counts (messages, previews). */
export const ADMIN_CHANGED_EVENT = "mayfly-admin-changed";
export const adminChanged = () => window.dispatchEvent(new Event(ADMIN_CHANGED_EVENT));

/** The dashboard hands its counts to the frame, so both always agree. */
const NavContext = createContext<((nav: AdminNav) => void) | null>(null);
export const useAdminNav = () => useContext(NavContext);

/** "Wednesday, 30 December 2026" in the viewer's own time. */
export function longDate(ms: number) {
  const day = new Date(ms);
  return `${day.toLocaleDateString("en-GB", { weekday: "long" })}, ${day.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
}

/** GET from an admin API; an ended sign-in goes back to the sign-in page. */
export async function adminGet<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "include" });
  if (response.status === 401) {
    window.location.assign(`/signin?tab=admin&next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    throw new Error("Your sign-in ran out. Please sign in again.");
  }
  const body = (await response.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (!response.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load this. Please try again.");
  return body;
}

function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [ref, open, close]);
}

function Search({ inputRef, onCommands }: { inputRef: RefObject<HTMLInputElement | null>; onCommands: () => void }) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  function load() {
    setOpen(true);
    setFailed(false);
    adminGet<{ items: SearchItem[] }>("/api/admin/dashboard?part=search").then((body) => setItems(body.items), () => setFailed(true));
  }

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length && items ? items.filter((item) => words.every((word) => item.text.includes(word))).slice(0, 7) : [];
  const fallback = `/board?q=${encodeURIComponent(query.trim())}`;

  return (
    <form
      ref={ref}
      className="md-search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        if (words.length) window.location.assign(hits[0]?.href ?? fallback);
      }}
    >
      <AdminIcon name="search" />
      <input
        ref={inputRef}
        type="search"
        aria-label="Search repo, branch or person"
        placeholder="Search repo, branch or person"
        autoComplete="off"
        value={query}
        onFocus={load}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
      />
      <button type="button" className="md-keys" aria-label="Quick commands, Ctrl K" title="Quick commands" onClick={onCommands}>Ctrl K</button>
      {open && words.length ? (
        <div className="md-pop">
          {hits.map((hit, i) => (
            <a key={`${hit.href}-${i}`} href={hit.href}>
              {hit.label}
              <small>{hit.detail}</small>
            </a>
          ))}
          {hits.length ? null : <p role="status">{failed ? "Search isn't working right now." : items ? "No matches." : "Searching…"}</p>}
          <a href={fallback}>Search the board for “{query.trim()}”</a>
        </div>
      ) : null}
    </form>
  );
}

function Slots({ slots }: { slots: AdminNav["slots"] | undefined }) {
  const total = slots?.total ?? 0;
  const used = slots?.used ?? 0;
  const awake = slots?.awake ?? 0;
  // Many slots share one bar.
  const parts = total > 12 ? 1 : total;
  return (
    <a className="md-slots" href="/admin?tab=previews" title={slots ? `Preview slots: ${used} of ${total} used, ${awake} awake` : undefined}>
      <span className="md-slots-mini" aria-hidden="true">
        {slots ? `${used}/${total}` : "–"}
        <small>slots</small>
      </span>
      <span className="md-slots-head">
        <strong>Preview slots</strong>
        <span>{slots ? `${used} of ${total} used` : "–"}</span>
      </span>
      <span className="md-segs" style={{ gridTemplateColumns: `repeat(${parts || 1}, 1fr)` }} aria-hidden="true">
        {total > 12 ? (
          <i>
            <b style={{ width: `${(awake / total) * 100}%` }} data-on="awake" />
            <b style={{ width: `${((used - awake) / total) * 100}%` }} data-on="used" />
          </i>
        ) : (
          Array.from({ length: parts || 1 }, (_, i) => <i key={i} data-on={i < awake ? "awake" : i < used ? "used" : undefined} />)
        )}
      </span>
      <span className="md-slots-foot">{slots ? `${awake} awake now` : "Loading…"}</span>
    </a>
  );
}

const hasMenu = (section: AdminSection): section is MenuSection => section in SECTION_MENUS;

/** Shows a part of this page in place, sliding in. False when the link is to another page, so the browser opens it. */
function openPart(href: string) {
  if (!isPartOfThisPage(href)) return false;
  const { pathname, search, hash } = new URL(href, window.location.href);
  if (pathname + search + hash !== window.location.pathname + window.location.search + window.location.hash) slideSection(() => showPart(href));
  return true;
}

/** What waits in each part, beside its name. */
const sectionCounts = (nav: AdminNav | null): Record<string, number | undefined> => ({
  "accounts low": nav?.low,
  "accounts repositories": nav?.requests,
  "messages unread": nav?.unread,
  "messages chat": nav?.chats,
});

/** A section's own menu, beside the page. Content draws its own (site-admin.tsx), since other editors use that page too. */
function SectionNav({ section, counts }: { section: MenuSection; counts: Record<string, number | undefined> }) {
  const part = useSectionPart(section);
  const items = SECTION_MENUS[section];
  const groups = [...new Set(items.map((item) => item.group))];
  return (
    <nav className="md-sub-nav" aria-label={`${SECTIONS.find((item) => item.id === section)!.label} sections`}>
      <label className="wa-nav-select md-sub-select">
        <span className="md-sr">Section</span>
        <select
          value={part}
          onChange={(event) => {
            const href = items.find((item) => item.id === event.target.value)!.href;
            if (!openPart(href)) window.location.assign(href);
          }}
        >
          {groups.map((group) => (
            <optgroup key={group} label={group}>
              {items.filter((item) => item.group === group).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="md-sub-list">
        <p className="md-sub-title">{SECTIONS.find((item) => item.id === section)!.label}</p>
        {groups.map((group) => (
          <div key={group} role="group" aria-label={group}>
            <p aria-hidden="true">{group}</p>
            <div>
              {items.filter((item) => item.group === group).map((item) => {
                const waiting = counts[`${section} ${item.id}`];
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={item.id === part ? "page" : undefined}
                    data-name={item.label}
                    style={{ "--n": items.indexOf(item) + 1 } as CSSProperties}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                      if (openPart(item.href)) event.preventDefault();
                    }}
                  >
                    <AdminIcon name={item.icon} />
                    {item.label}
                    {waiting ? <span className="wa-badge">{waiting}</span> : null}
                  </a>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </nav>
  );
}

export function AdminFrame({
  section,
  title,
  sub,
  pageSearch,
  ownNav = false,
  searchRef,
  theme,
  onTheme,
  onSignOut,
  onCommands,
  user,
  onUserSignOut,
  githubConnected,
  banner,
  children,
  extras,
  corner,
}: {
  section: AdminSection;
  title?: string;
  /** The line under the title, when the page is not one of the sidebar's own. */
  sub?: string;
  /** The page filters its own list, so the search box works on that instead of the whole server. */
  pageSearch?: { value: string; onChange: (value: string) => void; placeholder: string };
  /** The page supplies the counts itself. */
  ownNav?: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  theme: "light" | "dark";
  onTheme: (theme: "light" | "dark") => void;
  onSignOut: () => void;
  onCommands: () => void;
  user: { name: string } | null;
  onUserSignOut: () => void;
  githubConnected?: boolean;
  banner?: ReactNode;
  children: ReactNode;
  extras?: ReactNode;
  /** Sits over the page, and is told how many live chats are waiting. */
  corner?: (chats: number) => ReactNode;
}) {
  const [nav, setNav] = useState<AdminNav | null>(null);
  const sideOpen = useSyncExternalStore(watchSide, sideIsOpen, () => false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const sideToggle = useRef<HTMLButtonElement>(null);
  const phoneMenu = useRef<HTMLButtonElement>(null);
  // On the thin bar, pointing at an icon slides its name out from behind the bar, over the page.
  const [pill, setPill] = useState<{ label: string; top: number; left: number; sub?: boolean } | null>(null);
  const pillOf = (label: string) => {
    const show = (target: HTMLElement) => {
      if (sideIsOpen() || window.matchMedia(NO_BAR).matches) return;
      setPill({ label, top: target.getBoundingClientRect().top, left: target.closest(".md-side")!.getBoundingClientRect().right });
    };
    const hide = () => setPill(null);
    return {
      onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => event.pointerType === "mouse" && show(event.currentTarget),
      onPointerLeave: hide,
      onFocus: (event: FocusEvent<HTMLElement>) => event.currentTarget.matches(":focus-visible") && show(event.currentTarget),
      onBlur: hide,
    };
  };
  const toggleSide = (open: boolean) => {
    setPill(null);
    setSide(open);
  };
  const closeSide = useCallback(() => {
    setSide(false);
    (window.matchMedia(NO_BAR).matches ? phoneMenu : sideToggle).current?.focus();
  }, []);
  // Some sections have a menu of their own. On their pages, clicking them again tucks that menu away or brings it back.
  // "first" until then: the page has just opened, and its menu waits for the page to arrive before it slides out.
  const [subMenu, setSubMenu] = useState<"first" | "open" | "closed">("first");
  const subOpen = subMenu !== "closed";
  // On phones: which section's menu is open inside the admin menu.
  const [inside, setInside] = useState<AdminSection | null>(MENUS[section] ? section : null);
  const subInside = useMedia(SUB_INSIDE) && sideOpen;
  /** True when the click only moved such a menu, so the page stays. */
  const moveSub = (id: AdminSection) => {
    if (!MENUS[id]) return false;
    if (subInside) setInside(inside === id ? null : id);
    else if (id !== section) return false;
    else if (window.matchMedia(SUB_INSIDE).matches) {
      setInside(id);
      toggleSide(true);
    } else if (sideOpen && window.matchMedia(SIDE_COVERS).matches) {
      // The admin menu covers the page here: put it away to show the page's own.
      setSubMenu("open");
      closeSide();
    } else setSubMenu(subOpen ? "closed" : "open");
    return true;
  };
  // A page's own menu is icons too, with a mouse. Content draws its menu itself, so this listens for both from here.
  const subItem = (target: EventTarget) => (target as Element).closest<HTMLElement>(".md-sub-list [data-name]");
  const overSub = (event: { target: EventTarget }) => {
    const item = subItem(event.target);
    if (!item || !window.matchMedia(SUB_ICONS).matches) return;
    // Where the menu's edge is once it has slid out, even if it is still on its way.
    const menu = item.closest<HTMLElement>(".md-sub-nav")!;
    setPill({ label: item.dataset.name!, top: item.getBoundingClientRect().top, left: menu.parentElement!.getBoundingClientRect().left + menu.offsetWidth, sub: true });
  };
  const leaveSub = (event: { target: EventTarget }) => {
    if (subItem(event.target)) setPill(null);
  };
  // The icons move with the page until they stick, and the pill does not.
  const subPill = pill?.sub === true;
  useEffect(() => {
    if (!subPill) return;
    const hide = () => setPill(null);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", hide, { capture: true });
  }, [subPill]);
  const partNow = () => (hasMenu(section) ? sectionPartFrom(section, window.location.pathname, window.location.search, window.location.hash) : window.location.hash.slice(1) || "home");
  // The page just clicked is lit at once, while it loads. If the person stays after all ("Leave site?"), it goes back.
  const [going, setGoing] = useState<AdminSection | null>(null);
  useEffect(() => {
    if (!going) return;
    const timer = window.setTimeout(() => setGoing(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [going]);
  // Where the menu covers the page, focus moves into it and Escape puts it away. Beside the page, it stays until the button closes it.
  useEffect(() => {
    if (!sideOpen || !window.matchMedia(SIDE_COVERS).matches) return;
    sideToggle.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeSide();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [sideOpen, closeSide]);
  useDismiss(menuRef, menuOpen, closeMenu);
  const current = SECTIONS.find((item) => item.id === section)!;

  useEffect(() => {
    if (ownNav) return;
    let cancelled = false;
    const load = () => {
      if (document.hidden) return;
      void fetch("/api/admin/dashboard?part=nav", { cache: "no-store", credentials: "include" })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: AdminNav | null) => {
          if (!cancelled && body) setNav(body);
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 30_000);
    window.addEventListener(ADMIN_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(ADMIN_CHANGED_EVENT, load);
    };
  }, [ownNav]);

  const waiting = nav ? nav.low + nav.unread + nav.chats + nav.failed + nav.requests : 0;

  return (
    <NavContext.Provider value={setNav}>
      <div className="md-app" data-sub={subMenu === "first" ? undefined : subMenu} onPointerOver={overSub} onFocus={overSub} onPointerOut={leaveSub} onBlur={leaveSub} onClick={leaveSub}>
        <aside className="md-side md-ui" id="md-side" aria-label="Admin menu">
          <div className="md-side-in">
            <a className="md-brand" href="/" aria-label="Mayfly home page">
              <MayflyMark />
              <span className="md-words">
                <b>mayfly</b>
                <small>Admin</small>
              </span>
            </a>
            <button
              ref={sideToggle}
              type="button"
              className="md-side-toggle"
              aria-expanded={sideOpen}
              aria-controls="md-side"
              aria-label={sideOpen ? "Close menu" : "Open menu"}
              onClick={() => (sideOpen ? (setPill(null), closeSide()) : toggleSide(true))}
              {...pillOf("Open menu")}
            >
              <AdminIcon name="next" />
              <span className="md-words">Close menu</span>
            </button>
            <div className="md-side-body">
              <nav aria-label="Admin">
                <ul className="md-nav">
                  {SECTIONS.map((item, index) => (
                    <li key={item.id}>
                      <a
                        href={item.href}
                        aria-current={item.id === section ? "page" : undefined}
                        data-on={item.id === (going ?? section) ? "1" : undefined}
                        aria-expanded={MENUS[item.id] && (subInside || item.id === section) ? (subInside ? inside === item.id : subOpen) : undefined}
                        style={{ "--n": index + 1 } as CSSProperties}
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          setPill(null);
                          if (moveSub(item.id)) event.preventDefault();
                          else setGoing(item.id);
                        }}
                        {...pillOf(item.label)}
                      >
                        <AdminIcon name={item.icon} />
                        <span className="md-words">{item.label}</span>
                        {item.id === "messages" && nav && nav.unread + nav.chats > 0 ? (
                          <span className="md-count">
                            {nav.unread + nav.chats}
                            <span className="md-sr"> unread</span>
                          </span>
                        ) : null}
                      </a>
                      {subInside && inside === item.id ? (
                        <ul className="md-nav-sub" aria-label={`${item.label} sections`}>
                          {MENUS[item.id]?.map((part) => (
                            <li key={part.id}>
                              <a
                                href={part.href}
                                aria-current={item.id === section && partNow() === part.id ? "page" : undefined}
                                onClick={(event) => {
                                  if (item.id !== "content" && openPart(part.href)) event.preventDefault();
                                  if (item.id === section) closeSide();
                                }}
                              >
                                <AdminIcon name={part.icon} />
                                {part.label}
                              </a>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </nav>
              <div className="md-side-foot">
                {githubConnected ? <p className="md-gh" title="GitHub connected"><span className="md-words">GitHub connected</span></p> : null}
                <Slots slots={nav?.slots} />
                <a className="md-me" href="/admin?tab=settings#two-step">
                  <span className="md-avatar" aria-hidden="true">A</span>
                  <span className="md-words">
                    <b>Admin</b>
                    <small data-off={nav && !nav.twoStep ? "1" : undefined}>{nav ? `Two-step sign-in ${nav.twoStep ? "on" : "off"}` : "Signed in"}</small>
                  </span>
                </a>
              </div>
            </div>
          </div>
        </aside>
        {pill ? (
          <div key={pill.label} className="md-ui md-side-pill" data-on={!pill.sub && pill.label === current.label ? "1" : undefined} data-sub={pill.sub ? "1" : undefined} style={{ top: pill.top, left: pill.left }} aria-hidden="true">
            {pill.label}
          </div>
        ) : null}
        <div className="md-scrim" aria-hidden="true" onClick={closeSide} />
        <div className="md-col">
          <header className="md-top md-ui" data-home={ownNav ? "1" : undefined}>
            <button ref={phoneMenu} type="button" className="md-phone-menu" aria-expanded={sideOpen} aria-controls="md-side" onClick={() => toggleSide(true)}>
              <AdminIcon name="menu" />
              Menu
            </button>
            {/* The dashboard has its greeting in the page, so there the search box comes first. */}
            {ownNav ? null : (
              <div className="md-top-t">
                <div className="md-title-row">
                  <p className="md-title">{title ?? current.label}</p>
                  {!title && current.badge ? <span className="md-pill">{current.badge}</span> : null}
                </div>
                {(sub ?? current.sub) ? <p>{sub ?? current.sub}</p> : null}
              </div>
            )}
            {pageSearch ? (
              <form className="md-search" role="search" onSubmit={(event) => event.preventDefault()}>
                <AdminIcon name="search" />
                <input
                  ref={searchRef}
                  type="search"
                  aria-label={pageSearch.placeholder}
                  placeholder={pageSearch.placeholder}
                  value={pageSearch.value}
                  onChange={(event) => pageSearch.onChange(event.target.value)}
                />
              </form>
            ) : (
              <Search inputRef={searchRef} onCommands={onCommands} />
            )}
            {githubConnected ? <span className="md-gh-chip"><AdminIcon name="pull" />GitHub connected</span> : null}
            <a className="md-icon-btn" href={ownNav ? "#attention" : "/admin#attention"} aria-label={`Notifications: ${waiting} waiting`}>
              <AdminIcon name="bell" />
              {waiting > 0 ? <span className="md-dot" /> : null}
            </a>
            <button
              type="button"
              className="md-icon-btn"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
            >
              <AdminIcon name={theme === "dark" ? "sun" : "moon"} />
            </button>
            <div className="md-menu" ref={menuRef}>
              <button type="button" className="md-top-me" aria-label="Admin menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
                <span className="md-avatar" aria-hidden="true">A</span>
                <AdminIcon name="chev" />
              </button>
              {menuOpen ? (
                <div className="md-pop md-pop-scroll">
                  <p>Workspace</p>
                  <a href="/board">Preview board</a>
                  <a href="/activity">Activity</a>
                  <a href="/cost">Cost</a>
                  <a href="/billing">Billing</a>
                  <a href="/docs">Docs</a>
                  <a href="/">Website</a>
                  {user ? (
                    <>
                      <p>{user.name}</p>
                      <a href="/account">Your account</a>
                      <a href="/repositories">Repositories</a>
                      <a href="/team">Team</a>
                    </>
                  ) : (
                    <a href={`/signin?next=${encodeURIComponent(window.location.pathname)}`}>Sign in as a client</a>
                  )}
                  <hr />
                  <button type="button" onClick={() => onTheme(theme === "dark" ? "light" : "dark")}>
                    {theme === "dark" ? "Light mode" : "Dark mode"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onCommands();
                    }}
                  >
                    Quick commands<small>Ctrl K</small>
                  </button>
                  {user ? <button type="button" onClick={onUserSignOut}>Sign out of {user.name}</button> : null}
                  <button type="button" onClick={onSignOut}>{user ? "Sign out of admin" : "Sign out"}</button>
                </div>
              ) : null}
            </div>
          </header>
          {banner}
          {hasMenu(section) ? (
            <div className="md-sub-layout">
              <SectionNav section={section} counts={sectionCounts(nav)} />
              <main className="board-content md-legacy md-sub-page">{children}</main>
            </div>
          ) : (
            <main className={ownNav ? "md-main" : "board-content md-legacy"}>{children}</main>
          )}
        </div>
      </div>
      {corner?.(nav?.chats ?? 0)}
      {extras}
    </NavContext.Provider>
  );
}

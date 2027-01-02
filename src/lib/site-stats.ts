import { keptOf } from "./billing";
import { ledgerFor, ledgerOf } from "./ledger";
import type { State } from "./store";

/**
 * Website numbers for Admin → Analytics, counted by Mayfly itself: visits, page views, where visits came from, and
 * errors. Only totals per day are kept. No IP address, cookie, name, email or browser is saved with them.
 *
 * This file only works things out; site-stats-store.ts keeps the numbers and server/routes/analytics.ts takes them in.
 * Days are UTC, like the rest of the admin.
 */

type Counts = Record<string, number>;
export type StatsDay = { visits: number; views: number; errors: number; pages: Counts; sources: Counts };
export type SiteErrorKind = "page" | "server";
export type SiteErrorEntry = { kind: SiteErrorKind; where: string; message: string; count: number; firstAt: string; lastAt: string };
export type SiteStats = { since: string; days: Record<string, StatsDay>; errors: SiteErrorEntry[] };

/** Twice the longest range on the page (90 days), so that one can be compared with the 90 days before it. */
export const KEPT_DAYS = 180;
/** Different pages and sources counted in one day. The rest go under "Other", so made-up ones can't fill the file. */
const MAX_PAGES = 80;
const MAX_SOURCES = 60;
const MAX_ERRORS = 50;
export const OTHER = "Other";
export const DIRECT = "Direct";

const DAY = 86_400_000;
export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The public website. Pages behind sign-in are the product, not the website, so they aren't counted as visits. */
const PUBLIC_PAGES = new Set(["about", "app", "blog", "careers", "clients", "contact", "docs", "faq", "pricing", "privacy", "services", "signin", "terms", "testimonials"]);
/** Pages with one more level worth seeing, such as /blog/a-post. */
const WITH_DETAIL = new Set(["blog", "careers", "docs", "services"]);
/** Errors can come from the signed-in pages too. Anything deeper is cut off: it can hold names or one-time tokens. */
const APP_PAGES = new Set(["account", "activity", "admin", "billing", "board", "checkout", "cost", "feedback", "join", "messages", "ops", "password", "payments", "policies", "pr-comments", "preview", "preview-settings", "repositories", "reset", "review", "team", "unsubscribe", "view"]);

function parts(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 500) return null;
  return value.split(/[?#]/)[0].toLowerCase().split("/").filter(Boolean);
}

/** The page a visit is counted under, or null when it isn't a page of the public website. */
export function publicPage(value: unknown): string | null {
  const [first, second] = parts(value) ?? [null];
  if (first === null) return null;
  if (first === undefined) return "/";
  if (!PUBLIC_PAGES.has(first)) return null;
  return second && WITH_DETAIL.has(first) && /^[a-z0-9][a-z0-9-]{0,79}$/.test(second) ? `/${first}/${second}` : `/${first}`;
}

/** The page an error is listed under. */
export function errorPage(value: unknown): string {
  const page = publicPage(value);
  if (page) return page;
  const first = parts(value)?.[0];
  return first && APP_PAGES.has(first) ? `/${first}` : "Another page";
}

const NAMED: [RegExp, string][] = [
  [/^(mail\.google\.com|com\.google\.android\.gm|gmail)$/, "Gmail"],
  [/^accounts\.google\./, DIRECT],
  [/^(google|(.+\.)?google\.[a-z.]{2,6}|com\.google\.android\.googlequicksearchbox)$/, "Google"],
  [/^(bing|(.+\.)?bing\.com)$/, "Bing"],
  [/^(duckduckgo|(.+\.)?duckduckgo\.com)$/, "DuckDuckGo"],
  [/^(linkedin|(.+\.)?linkedin\.com|lnkd\.in|com\.linkedin\.android)$/, "LinkedIn"],
  [/^(x|twitter|t\.co|(.+\.)?x\.com|(.+\.)?twitter\.com)$/, "X"],
  [/^(instagram|ig|(.+\.)?instagram\.com)$/, "Instagram"],
  [/^(facebook|fb|(.+\.)?facebook\.com)$/, "Facebook"],
  [/^(whatsapp|wa\.me|(.+\.)?whatsapp\.com)$/, "WhatsApp"],
  [/^(youtube|(.+\.)?youtube\.com|youtu\.be)$/, "YouTube"],
  [/^(pinterest|(.+\.)?pinterest\.[a-z.]{2,6}|pin\.it)$/, "Pinterest"],
  [/^(reddit|(.+\.)?reddit\.com)$/, "Reddit"],
  [/^(github|(.+\.)?github\.com)$/, "GitHub"],
  [/^(snapchat|(.+\.)?snapchat\.com)$/, "Snapchat"],
  [/^(mastodon|mastodon\.social)$/, "Mastodon"],
  [/^(hackernews|news\.ycombinator\.com)$/, "Hacker News"],
  [/^(chatgpt|chatgpt\.com)$/, "ChatGPT"],
  [/^mayfly app$/, "Mayfly app"],
];

const nameOf = (key: string) => NAMED.find(([pattern]) => pattern.test(key))?.[1];

/**
 * Where a visit came from, as a short name. A ?utm_source= on the link wins, since whoever shared it chose it. Then the
 * site the visitor came from: only its host name, never the page there. Mayfly's own pages, and nothing, are "Direct".
 */
export function sourceName(from: { utm?: unknown; ref?: unknown }, ownHost = ""): string {
  const utm = typeof from.utm === "string" ? from.utm.trim().toLowerCase() : "";
  // An email address or a long code in a link isn't a source, and could be about one person.
  if (/^[a-z0-9][a-z0-9 ._-]{0,39}$/.test(utm)) return nameOf(utm) ?? utm;
  const ref = typeof from.ref === "string" ? from.ref.trim().toLowerCase().replace(/^www\./, "") : "";
  const own = ownHost.toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");
  if (!ref || ref === own || ref.length > 80 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(ref) || /^[\d.]+$/.test(ref)) return DIRECT;
  return nameOf(ref) ?? ref;
}

/** An error's text without what it may carry about a person: addresses, links' details, long codes. Null when it's noise. */
export function errorText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/^\s*Uncaught (\(in promise\) )?/, "")
    .replace(/[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g, "[email]")
    .replace(/(https?:\/\/[^\s/?#"']+)[^\s"']*/g, "$1")
    .replace(/[A-Za-z0-9+_-]{24,}/g, "[…]")
    .trim()
    .slice(0, 200);
  // Browsers say only this about other sites' scripts; the second is a harmless layout notice.
  if (!text || /^script error\.?$/i.test(text) || /ResizeObserver loop/i.test(text)) return null;
  if (/(chrome|moz|safari-web)-extension/i.test(value)) return null;
  return text;
}

// ---------- Counting ----------

export const emptyStats = (nowMs = Date.now()): SiteStats => ({ since: new Date(nowMs).toISOString(), days: {}, errors: [] });
const emptyDay = (): StatsDay => ({ visits: 0, views: 0, errors: 0, pages: {}, sources: {} });

function dayOf(stats: SiteStats, nowMs: number) {
  const key = dayKey(nowMs);
  if (!Object.hasOwn(stats.days, key)) {
    stats.days[key] = emptyDay();
    const oldest = dayKey(nowMs - (KEPT_DAYS - 1) * DAY);
    for (const day of Object.keys(stats.days)) if (day < oldest) delete stats.days[day];
  }
  return stats.days[key];
}

function add(counts: Counts, key: string, max: number) {
  const name = Object.hasOwn(counts, key) || Object.keys(counts).length < max ? key : OTHER;
  counts[name] = (Object.hasOwn(counts, name) ? counts[name] : 0) + 1;
}

/** One page view. `source` is given on the first page of a visit, and makes it count as a visit too. */
export function countView(stats: SiteStats, page: string, source: string | null, nowMs = Date.now()) {
  const day = dayOf(stats, nowMs);
  day.views += 1;
  add(day.pages, page, MAX_PAGES);
  if (source === null) return;
  day.visits += 1;
  add(day.sources, source, MAX_SOURCES);
}

/** The same error in the same place is one entry with a count. The ones seen longest ago make room for new ones. */
export function countError(stats: SiteStats, error: Pick<SiteErrorEntry, "kind" | "where" | "message">, nowMs = Date.now()) {
  dayOf(stats, nowMs).errors += 1;
  const at = new Date(nowMs).toISOString();
  const same = stats.errors.find((item) => item.kind === error.kind && item.where === error.where && item.message === error.message);
  if (same) {
    same.count += 1;
    same.lastAt = at;
  } else stats.errors.push({ kind: error.kind, where: error.where, message: error.message, count: 1, firstAt: at, lastAt: at });
  stats.errors.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  stats.errors.length = Math.min(stats.errors.length, MAX_ERRORS);
}

// ---------- Reading what was saved ----------

const whole = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0);
const isDate = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function asCounts(value: unknown): Counts {
  return Object.fromEntries(Object.entries(record(value)).filter(([key, n]) => key.length <= 100 && whole(n) > 0)) as Counts;
}

export function asStats(value: unknown, nowMs = Date.now()): SiteStats {
  const raw = record(value);
  if (!isDate(raw.since)) return emptyStats(nowMs);
  const days: SiteStats["days"] = {};
  for (const [key, entry] of Object.entries(record(raw.days))) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const day = record(entry);
    days[key] = { visits: whole(day.visits), views: whole(day.views), errors: whole(day.errors), pages: asCounts(day.pages), sources: asCounts(day.sources) };
  }
  const errors = (Array.isArray(raw.errors) ? raw.errors : []).map(record).flatMap((item): SiteErrorEntry[] =>
    (item.kind === "page" || item.kind === "server") && typeof item.where === "string" && typeof item.message === "string" && isDate(item.firstAt) && isDate(item.lastAt) && whole(item.count)
      ? [{ kind: item.kind, where: item.where.slice(0, 200), message: item.message.slice(0, 200), count: whole(item.count), firstAt: item.firstAt, lastAt: item.lastAt }]
      : [],
  );
  return { since: raw.since, days, errors: errors.slice(0, MAX_ERRORS) };
}

// ---------- The Analytics page ----------

export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];
/** `before` is the same number of days just before, or null when Mayfly wasn't counting for all of them. */
export type Compared = { now: number; before: number | null };
export type AnalyticsReport = {
  at: string;
  range: Range;
  /** The day counting began. Accounts and ratings are older; visits, sources and errors start here. */
  since: string;
  visits: Compared;
  views: Compared;
  errors: Compared;
  signups: Compared;
  /** Oldest first, one for each day of the range. */
  days: { day: string; visits: number; views: number; signups: number; errors: number }[];
  pages: { page: string; views: number }[];
  /** `signups` are accounts made in the range by people who first came from there. */
  sources: { source: string; visits: number; signups: number }[];
  /** Accounts made in the range with no source: made by the admin, or before this was counted. */
  unknownSource: number;
  /**
   * People who signed up in the range, and how far they have got since. `visits` and `signupsCounted` cover only the
   * days both were counted, so dividing them is fair.
   */
  funnel: { visits: number; signupsCounted: number; signups: number; connected: number; previewed: number; paid: number };
  errorList: SiteErrorEntry[];
  /** From "Send feedback", 1 to 5. `spread` is how many gave 1, 2, 3, 4 and 5. */
  rating: { average: number | null; count: number; spread: number[] };
};

export const asRange = (value: unknown): Range => RANGES.find((range) => String(range) === String(value)) ?? 30;

export function analyticsOf(stats: SiteStats, state: State, range: Range, nowMs = Date.now()): AnalyticsReport {
  const today = Date.parse(dayKey(nowMs));
  const keys = Array.from({ length: range }, (_, i) => dayKey(today - (range - 1 - i) * DAY));
  const beforeKeys = keys.map((key) => dayKey(Date.parse(key) - range * DAY));
  const from = keys[0];
  const since = dayKey(Date.parse(stats.since));
  const inRange = (iso: string) => iso.slice(0, 10) >= from && iso.slice(0, 10) <= keys[range - 1];
  const at = (key: string) => (Object.hasOwn(stats.days, key) ? stats.days[key] : emptyDay());

  const compare = (field: "visits" | "views" | "errors"): Compared => ({
    now: keys.reduce((sum, key) => sum + at(key)[field], 0),
    before: since <= beforeKeys[0] ? beforeKeys.reduce((sum, key) => sum + at(key)[field], 0) : null,
  });

  const total = (field: "pages" | "sources") => {
    const sums = new Map<string, number>();
    for (const key of keys) for (const [name, n] of Object.entries(at(key)[field])) sums.set(name, (sums.get(name) ?? 0) + n);
    return sums;
  };

  // Team members join a client's account, so, as on the dashboard, only the accounts themselves are counted.
  const accounts = (state.users ?? []).filter((user) => !user.teamOwnerId);
  const made = accounts.filter((user) => inRange(user.createdAt));
  const madeOn = new Map<string, number>();
  for (const user of accounts) madeOn.set(user.createdAt.slice(0, 10), (madeOn.get(user.createdAt.slice(0, 10)) ?? 0) + 1);

  const visitsFrom = total("sources");
  const signupsFrom = new Map<string, number>();
  for (const user of made) if (user.source) signupsFrom.set(user.source, (signupsFrom.get(user.source) ?? 0) + 1);

  const owners = new Set(Object.values(state.repoOwners ?? {}));
  const previewOwners = new Set(state.environments.map((env) => ledgerFor(state, env.repository)));
  const visits = compare("visits");

  const ratings = (state.messages ?? []).flatMap((message) => (message.kind === "feedback" && message.rating && inRange(message.createdAt) ? [message.rating] : []));

  return {
    at: new Date(nowMs).toISOString(),
    range,
    since: stats.since,
    visits,
    views: compare("views"),
    errors: compare("errors"),
    signups: { now: made.length, before: beforeKeys.reduce((sum, key) => sum + (madeOn.get(key) ?? 0), 0) },
    days: keys.map((key) => ({ day: key, visits: at(key).visits, views: at(key).views, signups: madeOn.get(key) ?? 0, errors: at(key).errors })),
    pages: [...total("pages")].map(([page, views]) => ({ page, views })).sort((a, b) => b.views - a.views || a.page.localeCompare(b.page)).slice(0, 8),
    sources: [...new Set([...visitsFrom.keys(), ...signupsFrom.keys()])]
      .map((source) => ({ source, visits: visitsFrom.get(source) ?? 0, signups: signupsFrom.get(source) ?? 0 }))
      .sort((a, b) => b.visits - a.visits || b.signups - a.signups || a.source.localeCompare(b.source))
      .slice(0, 8),
    unknownSource: made.filter((user) => !user.source).length,
    funnel: {
      visits: visits.now,
      signupsCounted: made.filter((user) => user.createdAt >= stats.since).length,
      signups: made.length,
      connected: made.filter((user) => owners.has(user.id)).length,
      previewed: made.filter((user) => previewOwners.has(user.id) || Boolean(state.accounts?.[user.id]?.welcome?.previewAt)).length,
      // Live payments that weren't refunded in full, as in Revenue.
      paid: made.filter((user) => (ledgerOf(state, user.id).billing?.orders ?? []).some((order) => order.status === "paid" && order.mode === "live" && keptOf(order) > 0)).length,
    },
    errorList: stats.errors.filter((item) => inRange(item.lastAt)).slice(0, 10),
    rating: {
      average: ratings.length ? Math.round((ratings.reduce((sum, n) => sum + n, 0) / ratings.length) * 10) / 10 : null,
      count: ratings.length,
      spread: [1, 2, 3, 4, 5].map((n) => ratings.filter((rating) => rating === n).length),
    },
  };
}

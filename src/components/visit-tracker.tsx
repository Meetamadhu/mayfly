"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { isInternalTraffic, SIGNUP_FLAG_COOKIE } from "@/lib/analytics-events";

/**
 * Tells Mayfly's own server about page views and broken pages, for Admin → Analytics. It sets no cookie and sends
 * nothing that says who the visitor is. Left out: the team's own browsers, and browsers that ask not to be tracked.
 */

/** In this tab: the visit has been counted, so later pages are only page views. */
const VISIT_KEY = "mayfly-visit";
/** In this browser: where its first visit came from. Sent once, if this person makes an account. */
const SOURCE_KEY = "mayfly-came-from";
/** In this browser: an account was just made here, and its source hasn't been saved yet. */
const PENDING_KEY = "mayfly-came-from-pending";
const SOURCE_DAYS = 30;
const MAX_ERRORS = 5;

type CameFrom = { ref: string; utm: string };

let lastPage = "";
const reported = new Set<string>();

function skip() {
  const asks = navigator as Navigator & { globalPrivacyControl?: boolean };
  return asks.globalPrivacyControl === true || asks.doNotTrack === "1" || navigator.webdriver === true || isInternalTraffic();
}

function send(url: string, body: unknown) {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", keepalive: true });
}

function cameFrom(): CameFrom {
  let ref = "";
  try {
    ref = new URL(document.referrer).hostname;
  } catch {
    // Opened directly.
  }
  const utm = new URLSearchParams(window.location.search).get("utm_source") ?? "";
  return { ref, utm: utm || (document.documentElement.dataset.app === "1" ? "mayfly app" : "") };
}

/** Keeps the first place that sent this browser here. A later one only replaces "nowhere in particular", or an old one. */
function rememberSource(from: CameFrom) {
  try {
    const saved = JSON.parse(localStorage.getItem(SOURCE_KEY) ?? "null") as (CameFrom & { at: number }) | null;
    const named = saved && (saved.utm || (saved.ref && saved.ref !== window.location.hostname));
    if (named && Date.now() - saved.at < SOURCE_DAYS * 86_400_000) return;
    localStorage.setItem(SOURCE_KEY, JSON.stringify({ ...from, at: Date.now() }));
  } catch {
    // No storage: this person's source stays unknown.
  }
}

/** After a new account: some are signed in at once, others only after the sign-in page, so this tries on each page until it can. */
function saveSource() {
  try {
    if (document.cookie.includes(`${SIGNUP_FLAG_COOKIE}=`)) localStorage.setItem(PENDING_KEY, "1");
    if (!localStorage.getItem(PENDING_KEY) || window.location.pathname.startsWith("/signin")) return;
    const { ref = "", utm = "" } = (JSON.parse(localStorage.getItem(SOURCE_KEY) ?? "null") ?? {}) as Partial<CameFrom>;
    void send("/api/account/source", { ref, utm })
      .then((response) => {
        if (response.ok) localStorage.removeItem(PENDING_KEY);
      })
      .catch(() => undefined);
  } catch {
    // No storage.
  }
}

export function reportPageError(message: unknown) {
  const text = typeof message === "string" ? message.slice(0, 500) : "";
  if (!text || reported.size >= MAX_ERRORS || reported.has(text) || skip()) return;
  reported.add(text);
  void send("/api/site/error", { page: window.location.pathname, message: text }).catch(() => undefined);
}

export function VisitTracker() {
  const path = usePathname();

  useEffect(() => {
    // React runs effects twice in development, and only a change of page is a new view.
    if (lastPage === path || skip()) return;
    // The admin's own way in: this browser is marked as the team's only once they have signed in.
    if (path === "/signin" && new URLSearchParams(window.location.search).get("tab") === "admin") return;
    lastPage = path;
    let first = false;
    try {
      first = !sessionStorage.getItem(VISIT_KEY);
      sessionStorage.setItem(VISIT_KEY, "1");
    } catch {
      // No storage: counted as a page view only, so one person never looks like many.
    }
    const from = first ? cameFrom() : null;
    if (from) rememberSource(from);
    saveSource();
    void send("/api/site/visit", { page: path, ...(from ? { first: true, ...from } : {}) }).catch(() => undefined);
  }, [path]);

  useEffect(() => {
    const broke = (event: ErrorEvent) => {
      // Files that didn't load, and add-ons' scripts, aren't Mayfly's errors.
      if (event.filename && !event.filename.startsWith(window.location.origin)) return;
      reportPageError(event.message);
    };
    const rejected = (event: PromiseRejectionEvent) => {
      const reason = event.reason as unknown;
      // A request stopped because the page was left, or the connection dropped.
      if (reason instanceof Error && (reason.name === "AbortError" || /failed to fetch|load failed|networkerror/i.test(reason.message))) return;
      reportPageError(reason instanceof Error ? `${reason.name}: ${reason.message}` : reason);
    };
    window.addEventListener("error", broke);
    window.addEventListener("unhandledrejection", rejected);
    return () => {
      window.removeEventListener("error", broke);
      window.removeEventListener("unhandledrejection", rejected);
    };
  }, []);

  return null;
}

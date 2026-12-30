"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MayflyMark } from "@/components/admin-header";
import { CONTACT_EMAIL, CONTACT_WHATSAPP, INSTAGRAM_URL, LINKEDIN_URL, MASTODON_URL, PINTEREST_URL, SNAPCHAT_URL, X_URL } from "@/lib/social";
import { ThemeToggle } from "@/components/theme-toggle";
import { useSiteLabels } from "@/components/site-labels";
import { RichText } from "@/components/rich-text";
import { defaultPages, defaultSite, publicSite, type PublicSite } from "@/lib/site-content";
import { mediaUrl } from "@/lib/rich-text";
import { PLAN_IDS, PLANS } from "@/lib/plans";
import { PlanCardDetails } from "@/components/plan-card";
import { DEMO_PUBLIC_REPOSITORY } from "@/lib/public-view";
import type { Overview } from "@/lib/types";
import { HomeEstimate } from "@/components/home-estimate";
import { useLandingMotion } from "@/components/landing-motion";

/**
 * The public home page from the design: a top bar, the headline, a picture of the Previews page in a browser
 * window (drawn with HTML, so it stays sharp), the four states a preview goes through, the life of one preview,
 * and the questions people ask first.
 */

const STATES: { tone: string; title: string; text: string }[] = [
  { tone: "building", title: "Building", text: "A pull request opens. Mayfly builds it and posts one link on the PR." },
  { tone: "awake", title: "Awake", text: "Reviewers click the link and see the change running in seconds." },
  { tone: "asleep", title: "Asleep", text: "When nobody has visited for a while, the preview stops. Nothing runs, nothing bills." },
  { tone: "removed", title: "Removed", text: "Merge or close the PR and the preview is deleted for you." },
];

const LIFE: { state: "building" | "awake" | "asleep"; share: number }[] = [
  { state: "building", share: 3 },
  { state: "awake", share: 12 },
  { state: "asleep", share: 52 },
  { state: "awake", share: 9 },
  { state: "asleep", share: 24 },
];

const MOMENTS: { at: number; when: string; what: string }[] = [
  { at: 0, when: "Mon 10:02", what: "Pull request #42 opens and is built in 14\u00a0s" },
  { at: 15, when: "10:30", what: "Nobody's looking, so it falls asleep" },
  { at: 67, when: "Tue 09:40", what: "A reviewer opens the link and it wakes up" },
  { at: 100, when: "Tue 16:15", what: "Merged, and the preview is gone" },
];

type SocialId = "linkedin" | "instagram" | "x" | "pinterest" | "snapchat" | "mastodon" | "whatsapp" | "email";

/**
 * Footer icons: the social profiles, then WhatsApp and email (the same settings as the Contact us page). An icon
 * whose address isn't set is left out.
 */
const SOCIAL: { id: SocialId; label: string; href: string; sameTab?: boolean }[] = [
  { id: "linkedin", label: "LinkedIn", href: LINKEDIN_URL },
  { id: "instagram", label: "Instagram", href: INSTAGRAM_URL },
  { id: "x", label: "X", href: X_URL },
  { id: "pinterest", label: "Pinterest", href: PINTEREST_URL },
  { id: "snapchat", label: "Snapchat", href: SNAPCHAT_URL },
  { id: "mastodon", label: "Mastodon", href: MASTODON_URL },
  { id: "whatsapp", label: "WhatsApp", href: CONTACT_WHATSAPP ? `https://wa.me/${CONTACT_WHATSAPP}` : "" },
  { id: "email", label: "Email", href: CONTACT_EMAIL ? `mailto:${CONTACT_EMAIL}` : "", sameTab: true },
];

/** Logo shapes from Simple Icons (CC0). */
const LOGOS: Partial<Record<SocialId, string>> = {
  pinterest: "M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z",
  snapchat: "M12.206.793c.99 0 4.347.276 5.93 3.821.529 1.193.403 3.219.299 4.847l-.003.06c-.012.18-.022.345-.03.51.075.045.203.09.401.09.3-.016.659-.12 1.033-.301.165-.088.344-.104.464-.104.182 0 .359.029.509.09.45.149.734.479.734.838.015.449-.39.839-1.213 1.168-.089.029-.209.075-.344.119-.45.135-1.139.36-1.333.81-.09.224-.061.524.12.868l.015.015c.06.136 1.526 3.475 4.791 4.014.255.044.435.27.42.509 0 .075-.015.149-.045.225-.24.569-1.273.988-3.146 1.271-.059.091-.12.375-.164.57-.029.179-.074.36-.134.553-.076.271-.27.405-.555.405h-.03c-.135 0-.313-.031-.538-.074-.36-.075-.765-.135-1.273-.135-.3 0-.599.015-.913.074-.6.104-1.123.464-1.723.884-.853.599-1.826 1.288-3.294 1.288-.06 0-.119-.015-.18-.015h-.149c-1.468 0-2.427-.675-3.279-1.288-.599-.42-1.107-.779-1.707-.884-.314-.045-.629-.074-.928-.074-.54 0-.958.089-1.272.149-.211.043-.391.074-.54.074-.374 0-.523-.224-.583-.42-.061-.192-.09-.389-.135-.567-.046-.181-.105-.494-.166-.57-1.918-.222-2.95-.642-3.189-1.226-.031-.063-.052-.15-.055-.225-.015-.243.165-.465.42-.509 3.264-.54 4.73-3.879 4.791-4.02l.016-.029c.18-.345.224-.645.119-.869-.195-.434-.884-.658-1.332-.809-.121-.029-.24-.074-.346-.119-1.107-.435-1.257-.93-1.197-1.273.09-.479.674-.793 1.168-.793.146 0 .27.029.383.074.42.194.789.3 1.104.3.234 0 .384-.06.465-.105l-.046-.569c-.098-1.626-.225-3.651.307-4.837C7.392 1.077 10.739.807 11.727.807l.419-.015h.06z",
  mastodon: "M23.268 5.313c-.35-2.578-2.617-4.61-5.304-5.004C17.51.242 15.792 0 11.813 0h-.03c-3.98 0-4.835.242-5.288.309C3.882.692 1.496 2.518.917 5.127.64 6.412.61 7.837.661 9.143c.074 1.874.088 3.745.26 5.611.118 1.24.325 2.47.62 3.68.55 2.237 2.777 4.098 4.96 4.857 2.336.792 4.849.923 7.256.38.265-.061.527-.132.786-.213.585-.184 1.27-.39 1.774-.753a.057.057 0 0 0 .023-.043v-1.809a.052.052 0 0 0-.02-.041.053.053 0 0 0-.046-.01 20.282 20.282 0 0 1-4.709.545c-2.73 0-3.463-1.284-3.674-1.818a5.593 5.593 0 0 1-.319-1.433.053.053 0 0 1 .066-.054c1.517.363 3.072.546 4.632.546.376 0 .75 0 1.125-.01 1.57-.044 3.224-.124 4.768-.422.038-.008.077-.015.11-.024 2.435-.464 4.753-1.92 4.989-5.604.008-.145.03-1.52.03-1.67.002-.512.167-3.63-.024-5.545zm-3.748 9.195h-2.561V8.29c0-1.309-.55-1.976-1.67-1.976-1.23 0-1.846.79-1.846 2.35v3.403h-2.546V8.663c0-1.56-.617-2.35-1.848-2.35-1.112 0-1.668.668-1.67 1.977v6.218H4.822V8.102c0-1.31.337-2.35 1.011-3.12.696-.77 1.608-1.164 2.74-1.164 1.311 0 2.302.5 2.962 1.498l.638 1.06.638-1.06c.66-.999 1.65-1.498 2.96-1.498 1.13 0 2.043.395 2.74 1.164.675.77 1.012 1.81 1.012 3.12z",
};

function SocialIcon({ id }: { id: SocialId }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", "aria-hidden": true as const };
  if (LOGOS[id]) {
    return (
      <svg {...common} fill="currentColor">
        <path d={LOGOS[id]} />
      </svg>
    );
  }
  if (id === "whatsapp") {
    return (
      <svg {...common} fill="currentColor">
        <path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.3 4.8 4.9-1.3A9.8 9.8 0 1 0 12 2.2zm0 17.9a8.1 8.1 0 0 1-4.1-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A8.1 8.1 0 1 1 12 20.1zm4.5-6c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3a2.6 2.6 0 0 0-.8 1.9c0 1.1.8 2.2.9 2.4.1.2 1.6 2.4 3.8 3.4 1.4.6 2 .7 2.7.6.4-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.4-.3z" />
      </svg>
    );
  }
  if (id === "email") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3.5 6.5 12 13l8.5-6.5" />
      </svg>
    );
  }
  if (id === "instagram") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.2" cy="6.8" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (id === "linkedin") {
    return (
      <svg {...common} fill="currentColor">
        <path d="M4.98 3.5C4.98 4.88 3.86 6 2.5 6S.02 4.88.02 3.5 1.14 1 2.5 1s2.48 1.12 2.48 2.5zM.24 8.25h4.52V23H.24V8.25zM8.34 8.25h4.33v2.01h.06c.6-1.14 2.08-2.34 4.28-2.34 4.58 0 5.42 3.01 5.42 6.93V23h-4.52v-6.84c0-1.63-.03-3.73-2.27-3.73-2.28 0-2.63 1.78-2.63 3.61V23H8.34V8.25z" />
      </svg>
    );
  }
  return (
    <svg {...common} fill="currentColor">
      <path d="M18.24 2.25h3.27l-7.14 8.16 8.4 11.34h-6.58l-5.15-6.73-5.9 6.73H1.88l7.64-8.72L1.5 2.25h6.75l4.66 6.16 5.33-6.16zm-1.15 17.55h1.81L7.08 4.05H5.14l11.95 15.75z" />
    </svg>
  );
}

/** Sample rows for the picture of the Previews page. */
const SAMPLE: { repo: "W" | "A"; tone: string; title: string; pr: number; who: string; branch: string; state: "awake" | "asleep" | "building"; visit: string; note?: string; cost: string }[] = [
  { repo: "W", tone: "blue", title: "Add billing export", pr: 42, who: "priya", branch: "feat/export", state: "awake", visit: "12 min ago", cost: "₹4.20" },
  { repo: "A", tone: "orange", title: "Fix date parsing", pr: 41, who: "sam", branch: "fix/dates", state: "asleep", visit: "3 h ago", cost: "₹1.80" },
  { repo: "W", tone: "blue", title: "New onboarding flow", pr: 44, who: "lee", branch: "ux/onboard", state: "building", visit: "just now", cost: "₹0.30" },
  { repo: "A", tone: "orange", title: "Upgrade dependencies", pr: 39, who: "sam", branch: "chore/deps", state: "asleep", visit: "1 day ago", note: "Expires in 3 h", cost: "₹1.10" },
  { repo: "W", tone: "blue", title: "Dark mode tokens", pr: 37, who: "ana", branch: "design/tokens", state: "awake", visit: "4 min ago", cost: "₹5.70" },
  { repo: "A", tone: "orange", title: "Search rewrite", pr: 36, who: "raj", branch: "feat/search", state: "asleep", visit: "2 days ago", cost: "₹2.20" },
];

const ACTION = { awake: "Open", asleep: "Wake", building: "Logs" } as const;

/**
 * Who uses Mayfly: three audiences (cut from six after Madhu's landing review, Dec 2026). The icon is a small line
 * drawing for the role.
 */

/**
 * The product, shown under the headline: the real Previews page as a client sees it, with sample pull requests,
 * light and dark to match the site's theme. Phones get a closer picture of the phone layout, so it can be read.
 */
function ProductPicture() {
  const alt =
    "A client's Previews page with sample pull requests: how many previews are awake and asleep, the amount saved this month, and each preview with its status, awake time, last visit and a button to open or wake it.";
  return (
    <figure className="lp-product" aria-label="What Mayfly looks like: the Previews page">
      <div className="lp-shot lp-shot-real">
        <div className="lp-shot-bar" aria-hidden="true">
          <span className="lp-shot-dots">
            <i />
            <i />
            <i />
          </span>
        </div>
        {(["light", "dark"] as const).map((theme) => (
          <picture key={theme} className="lp-shot-picture">
            <source media="(max-width: 640px)" srcSet={`/screens/board-client-phone-${theme}.webp`} width={780} height={1052} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className={`lp-shot-img lp-shot-img-${theme}`}
              src={`/screens/board-client-${theme}.webp`}
              width={2064}
              height={1316}
              alt={alt}
              {...(theme === "light" ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
            />
          </picture>
        ))}
      </div>
    </figure>
  );
}

/** What Mayfly writes a Dockerfile for. Keep in step with auto-dockerfile.ts and /docs/supported-apps. */
const STACKS = [
  "Next.js",
  "React",
  "Vue",
  "Angular",
  "Vite",
  "Node.js",
  "Express",
  "NestJS",
  "Django",
  "Flask",
  "FastAPI",
  "Go",
  "Spring Boot",
  "Plain HTML",
];

/**
 * What happens after "Start free". A client asks for a repository on /repositories and the Mayfly team approves it,
 * so the second step says so. Change it when clients can connect repositories themselves.
 */
const START_STEPS: { title: string; text: string }[] = [
  { title: "Create an account", text: "Use GitHub, Google, or your email and a password. No card needed." },
  { title: "Connect your GitHub repository", text: "Enter its name and ask to connect it. The Mayfly team approves each one." },
  { title: "Open a pull request", text: "Mayfly builds it and posts the preview link on the pull request." },
];

/**
 * What Mayfly does with a connected repository. Every line matches the code: builder.ts clones, pr-head.ts reads pull
 * requests, and http.ts holds the only writes to GitHub (comments and commit statuses). The app's permissions are in
 * deploy/aws/README.md. Keep this, /docs/github-access and the code in step.
 */
const ACCESS: { kind: "read" | "write" | "never"; title: string; items: string[] }[] = [
  { kind: "read", title: "Reads", items: ["The code in repositories you connect, to build previews", "Their pull requests, with commits and comments"] },
  { kind: "write", title: "Adds", items: ["Comments on pull requests: the preview link, feedback and expiry notes", "A Mayfly status check on the commit"] },
  { kind: "never", title: "Never does", items: ["Push or change your code", "Merge or close pull requests", "Change repository settings"] },
];

/**
 * Where a visitor can open a preview that really runs: NEXT_PUBLIC_LIVE_DEMO_URL, or else the server's demo preview
 * (DEMO_PREVIEW) under its public name. Null when there is neither, or when it would ask for a password.
 */
function liveDemoHref(overview: Partial<Overview> | null): string | null {
  if (process.env.NEXT_PUBLIC_LIVE_DEMO_URL) return process.env.NEXT_PUBLIC_LIVE_DEMO_URL;
  const config = overview?.config;
  if (!config?.demo || config.privatePreviews || config.deployer === "fake") return null;
  const env = overview?.environments?.find((item) => `${item.repository}#${item.prNumber}` === config.demo && item.status === "ready");
  return env ? `/p/${DEMO_PUBLIC_REPOSITORY}/${env.prNumber}/` : null;
}

type Live = { up: number; awake: number } | null;

/** "3 previews up: 1 awake, 2 asleep", or "all asleep, costing nothing" when none is awake. */
function liveBadge(live: { up: number; awake: number }) {
  const awake = Math.min(live.awake, live.up);
  const asleep = live.up - awake;
  const up = (
    <>
      <b>{live.up}</b> preview{live.up === 1 ? "" : "s"} up
    </>
  );
  if (awake === 0) return <>{up}, {live.up === 1 ? "asleep" : "all asleep"} and costing nothing</>;
  if (asleep === 0)
    return (
      <>
        {up}, <b className="lp-badge-awake">{live.up === 1 ? "awake" : "all awake"}</b>
      </>
    );
  return (
    <>
      {up}: <b className="lp-badge-awake">{awake} awake</b>, <b>{asleep}</b> asleep
    </>
  );
}

export function Landing({ site, inShell = false }: { site?: PublicSite; inShell?: boolean } = {}) {
  const content = site ?? publicSite(defaultSite());
  const home = content.pages.home;
  const homeFaqs = content.faqs.filter((faq) => faq.home === true);
  const usps = Array.isArray(home.usps) && home.usps.length ? (home.usps as string[]) : ["Free for one project, no card, then from ₹1.50 per awake hour", "For teams on GitHub", "Uses your Dockerfile, or writes one"];
  const aboutVision = typeof content.pages.about.vision === "string" ? content.pages.about.vision.trim() : "";
  const vision = (typeof home.vision === "string" && home.vision.trim()) || aboutVision || "Let everyone on a team see a change working before it ships, without paying for servers that sit idle.";
  const serviceCards = content.services.filter((item) => item.published !== false).slice(0, 3);
  const customTitle = typeof home.title === "string" && home.title !== DEFAULT_HOME_TITLE ? home.title : null;
  const [live, setLive] = useState<Live>(null);
  const [demoHref, setDemoHref] = useState(() => liveDemoHref(null));
  const [signedIn, setSignedIn] = useState(false);
  // A signed-in user (not an admin) gets "Your previews" in place of Sign in / Sign up.
  const [userSignedIn, setUserSignedIn] = useState(false);
  // "Start free": straight to Create account for visitors; signed-in people go to their previews.
  const startHref = signedIn || userSignedIn ? "/board" : "/signin?tab=signup";

  // The full app page is /app (the home section links to it); old links to /#app go there.
  useEffect(() => {
    if (window.location.hash === "#app") window.location.replace("/app");
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/environments", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (cancelled || !body?.summary) return;
        setLive({ up: Number(body.summary.live) || 0, awake: Number(body.summary.awake) || 0 });
        setDemoHref(liveDemoHref(body));
      })
      .catch(() => {});
    fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
      .then((response) => response.json())
      .then((body: { signedIn?: boolean }) => {
        if (!cancelled) setSignedIn(Boolean(body.signedIn));
      })
      .catch(() => {});
    fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { user?: unknown } | null) => {
        if (!cancelled) setUserSignedIn(Boolean(body?.user));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Underline the menu link for the section on screen (aria-current marks it for screen readers too).
  const [currentSection, setCurrentSection] = useState<string | null>(null);
  useEffect(() => {
    const ids = NAV_LINKS.map((link) => link.href).filter((href) => href.startsWith("#")).map((href) => href.slice(1));
    const sections = ids.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el));
    if (!sections.length || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
        let best: string | null = null;
        let bestRatio = 0;
        for (const id of ids) {
          const ratio = visible.get(id) ?? 0;
          if (ratio > bestRatio) {
            best = id;
            bestRatio = ratio;
          }
        }
        setCurrentSection(best);
      },
      { rootMargin: "-80px 0px -45% 0px", threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const rootRef = useRef<HTMLDivElement>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const watchRef = useRef<HTMLButtonElement>(null);

  // Links to /#video open the video, but it waits for Play.
  useEffect(() => {
    if (window.location.hash === "#video") setVideoOpen(true);
  }, []);
  useLandingMotion(rootRef);

  return (
    <div className="lp lp-home" ref={rootRef} data-shell={inShell ? "1" : undefined}>
      {inShell ? null : (
        <a className="lp-skip" href="#lp-title">
          Skip to content
        </a>
      )}
      {typeof home.announcement === "string" && home.announcement ? (
        <p className="ws-announce">
          {typeof home.announcementHref === "string" && home.announcementHref ? <a href={home.announcementHref}>{home.announcement}</a> : home.announcement}
        </p>
      ) : null}
      {/* Inside the app shell (sidebar), the shell draws the site header and footer. */}
      {inShell ? null : <SiteHeader current={currentSection} sticky pagePath="/" session={{ admin: signedIn, user: userSignedIn }} />}

      <div className="lp-hero-band">
        <div className="lp-hero-grid">
          <section className="lp-hero2" aria-labelledby="lp-title">
            <div className="lp-hero-lead">
              <p className="lp-badge">
                <i aria-hidden="true" />
                <span>{live && live.up > 0 ? liveBadge(live) : "Preview environments for pull requests"}</span>
              </p>
              <h1 id="lp-title">
                {customTitle ?? (
                  <>
                    <span className="lp-title-line">
                      <span className="lp-title-lead">
                        A <span className="lp-live-word">preview</span> for every
                      </span>{" "}
                      pull request.
                    </span>{" "}
                    <span className="lp-title-line">
                      It <span className="lp-sleep-word">sleeps</span> when nobody&apos;s looking.
                    </span>
                  </>
                )}
              </h1>
              <p className="lp-hero-plain">Open a pull request, and your team gets a link to try the change before it goes live.</p>
            </div>
            {/* The reading order is the phone's order: headline, product, buttons. Wide screens place the picture
                beside the text (landing-home.css), so keyboard focus never jumps back up the page. */}
            <div className="lp-shot-wrap lp-product-wrap" id="video">
              {videoOpen ? (
                <HeroVideo
                  onClose={() => {
                    // Back to the button that opened it, unless the keyboard has since moved on.
                    const inVideo = document.getElementById("video")?.contains(document.activeElement);
                    setVideoOpen(false);
                    if (inVideo) watchRef.current?.focus({ preventScroll: true });
                  }}
                />
              ) : (
                <ProductPicture />
              )}
            </div>
            <div className="lp-hero-actions">
              <div className="lp-cta">
                <a className="lp-btn lp-btn-lg" href={startHref}>
                  Start free
                </a>
                <a className="lp-btn-ghost lp-btn-lg" href="#how">
                  See how it works
                </a>
              </div>
              <button ref={watchRef} type="button" className="lp-video-link lp-hero-watch" onClick={() => setVideoOpen(true)}>
                <span className="lp-video-link-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                    <path d="M8 5.5v13l10.5-6.5z" />
                  </svg>
                </span>
                Watch Mayfly in 3 minutes
              </button>
            </div>
            <ul className="lp-hero-facts">
              {usps.map((usp) => (
                <li key={usp}>{usp}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <div className="lp-band lp-band-how">
        <section className="lp-section" id="how" aria-labelledby="lp-how-title">
          <p className="lp-kicker">From pull request to merge</p>
          <h2 id="lp-how-title">How it works</h2>
          <ol className="lp-states">
            {STATES.map((state) => (
              <li key={state.title}>
                <h3>
                  <span className="lp-state-pill" data-tone={state.tone}>{state.title}</span>
                </h3>
                <p>{state.text}</p>
              </li>
            ))}
          </ol>

          <figure className="lp-life">
            <figcaption>The life of one preview</figcaption>
            <div
              className="lp-line"
              role="img"
              aria-label="A preview builds in seconds, is awake while people look at it, sleeps for most of its life, and is removed when the pull request is merged."
            >
              {LIFE.map((part, index) => (
                <span key={index} data-life={part.state} style={{ flexGrow: part.share }}>
                  <span className="visually-hidden">{part.state === "building" ? "Building" : part.state === "awake" ? "Awake" : "Asleep"}</span>
                </span>
              ))}
              {MOMENTS.map((moment) => (
                <i key={moment.what} className="lp-tick" style={{ left: `${moment.at}%` }} />
              ))}
            </div>
            <ol className="lp-moments">
              {MOMENTS.map((moment) => (
                <li key={moment.what}>
                  <span className="lp-when">{moment.when}</span>
                  <span>{moment.what}</span>
                </li>
              ))}
            </ol>
            <p className="lp-key">
              <span>
                <i data-life="building" aria-hidden="true" /> Building
              </span>
              <span>
                <i data-life="awake" aria-hidden="true" /> Awake
              </span>
              <span>
                <i data-life="asleep" aria-hidden="true" /> Asleep
              </span>
              <span>
                <i data-life="removed" aria-hidden="true" /> Removed
              </span>
            </p>
          </figure>
          <div className="lp-start" id="start">
            <h3>After you press Start free</h3>
            <ol>
              {START_STEPS.map((step, index) => (
                <li key={step.title}>
                  <span className="lp-start-num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div>
                    <b>{step.title}</b>
                    <p>{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          {/* Old links to /#who and /#use-cases land here: who it is for, in one line. */}
          <span id="who" className="lp-anchor" aria-hidden="true" />
          <span id="use-cases" className="lp-anchor" aria-hidden="true" />
        </section>
      </div>

      {/* What Mayfly does: the company's aim, the services (edited in Admin → Website) and the stacks it can build. */}
      <section className="lp-proof" aria-labelledby="lp-proof-title">
        <div className="lp-proof-head">
          <p className="lp-kicker">What we offer</p>
          <h2 id="lp-proof-title">What Mayfly does</h2>
          <p className="lp-proof-lede">{vision}</p>
          <a className="lp-proof-more" href="/about">
            More about Mayfly <span aria-hidden="true">→</span>
          </a>
        </div>
        {serviceCards.length ? (
          <ul className="lp-service-cards">
            {serviceCards.map((item) => {
              const href = typeof item.ctaHref === "string" && item.ctaHref ? item.ctaHref : `/services#${String(item.slug ?? "")}`;
              const label = typeof item.ctaLabel === "string" && item.ctaLabel ? item.ctaLabel : "Learn more";
              const price = typeof item.priceNote === "string" ? item.priceNote : "";
              return (
                <li key={item.id}>
                  <h3>{String(item.name ?? "")}</h3>
                  <p>{String(item.summary ?? "")}</p>
                  {price ? <p className="lp-service-price">{price}</p> : null}
                  <a className="lp-btn-ghost" href={label === "Start free" ? startHref : href} aria-label={`${label}: ${String(item.name ?? "")}`}>
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="lp-stacks" id="stacks">
          <h3>Works with your stack</h3>
          <p>Mayfly uses the Dockerfile in your repository. If there isn&apos;t one, it writes one for these:</p>
          <ul>
            {STACKS.map((stack) => (
              <li key={stack}>{stack}</li>
            ))}
          </ul>
          <a className="lp-proof-more" href="/docs/supported-apps">
            See what each app needs <span aria-hidden="true">→</span>
          </a>
        </div>
      </section>

      <section className="lp-show" aria-label="How Mayfly connects to GitHub">
        <figure className="lp-show-card">
          <div className="lp-show-art" aria-hidden="true">
            <div className="lp-mock">
              <div className="lp-mock-head">
                <span className="lp-mock-icon">
                  <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor">
                    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
                  </svg>
                </span>
                <span className="lp-mock-title">
                  <b>Repository access</b>
                  <small>Only select repositories</small>
                </span>
                <span className="lp-mock-chip">2 selected</span>
              </div>
              <div className="lp-mock-body">
                {SHOW_REPOS.map((repo) => (
                  <div key={repo.name} className="lp-mock-repo" data-on={repo.on ? "1" : undefined}>
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 19V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h12v-4" />
                    </svg>
                    <span className="lp-mock-title">
                      <b>{repo.name}</b>
                      <small>{repo.kind}</small>
                    </span>
                    <i className="lp-mock-check">
                      {repo.on ? (
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="m5 12.5 4.5 4.5L19 7.5" />
                        </svg>
                      ) : null}
                    </i>
                  </div>
                ))}
                <div className="lp-mock-actions">
                  <span className="lp-mock-btn" data-quiet="1">Cancel</span>
                  <span className="lp-mock-btn">Connect GitHub</span>
                </div>
              </div>
            </div>
          </div>
          <figcaption>
            <p className="lp-kicker">GitHub App</p>
            <h3>Authorise only the repositories you choose</h3>
            <p>Install Mayfly as a GitHub App. You pick the repositories, and access stays in GitHub settings.</p>
          </figcaption>
        </figure>
        <figure className="lp-show-card">
          <div className="lp-show-art" aria-hidden="true">
            <div className="lp-mock">
              <div className="lp-mock-head">
                <span className="lp-mock-icon">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="6" cy="6" r="2.5" />
                    <circle cx="6" cy="18" r="2.5" />
                    <circle cx="18" cy="18" r="2.5" />
                    <path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4m2.5-2.5L11 6l2.5 2.5" />
                  </svg>
                </span>
                <span className="lp-mock-title">
                  <b>New checkout</b>
                  <small>Pull request #42</small>
                </span>
                <span className="lp-mock-chip">Open</span>
              </div>
              <div className="lp-mock-body">
                <div className="lp-mock-comment">
                  <div className="lp-mock-author">
                    <span className="lp-mock-avatar">
                      <MayflyMark />
                    </span>
                    <b>mayfly</b>
                    <span className="lp-mock-bot">bot</span>
                    <small>commented now</small>
                  </div>
                  <div className="lp-mock-text">
                    <strong>Preview is ready</strong>
                    <p><code>feat/checkout</code> is awake. Open the preview to review the change.</p>
                    <div className="lp-mock-foot">
                      <span className="lp-mock-status"><i />Awake</span>
                      <span className="lp-mock-btn">
                        Open preview
                        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M7 17 17 7M8 7h9v9" />
                        </svg>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <figcaption>
            <p className="lp-kicker">On the pull request</p>
            <h3>One comment, and a preview link</h3>
            <p>Mayfly posts the preview link in one comment on the pull request, and updates it with each new commit.</p>
          </figcaption>
        </figure>
        <div className="lp-access">
          <h3>What Mayfly can do in your repositories</h3>
          <div className="lp-access-cols">
            {ACCESS.map((group) => (
              <div key={group.title} data-kind={group.kind}>
                <h4>{group.title}</h4>
                <ul>
                  {group.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="lp-access-foot">
            Signing in with GitHub shares your profile and email address. It doesn&apos;t give Mayfly your code.
          </p>
          <p className="lp-access-links">
            <a href="/docs/github-access">GitHub access and how to disconnect</a>
            <a href="/privacy">Privacy Policy</a>
          </p>
        </div>
      </section>

      <div className="lp-band lp-band-plans">
        <section className="lp-section" id="plans" aria-labelledby="lp-plans-title">
          <p className="lp-kicker">Plans</p>
          <h2 id="lp-plans-title">Pay for the hours someone is looking.</h2>
          <HomeEstimate />
          <ul className="pr-grid">
            {PLAN_IDS.map((id) => {
              const plan = PLANS[id];
              return (
                <li key={plan.id} className="pr-card" data-plan={plan.id} data-featured={plan.id === "payg" ? "1" : undefined}>
                  <PlanCardDetails plan={plan} heading="h3" />
                  <div className="pr-card-foot">
                    {plan.id === "sandbox" ? (
                      <a className="lp-btn-ghost lp-plan-cta pr-pick" href={startHref}>
                        Start free
                      </a>
                    ) : plan.id === "enterprise" ? (
                      <a className="lp-btn-ghost lp-plan-cta pr-pick" href="/contact?topic=sales">
                        Contact sales
                      </a>
                    ) : (
                      <a className="lp-btn lp-plan-cta pr-pick" href={signedIn || userSignedIn ? "/pricing" : "/signin?tab=signup&next=/pricing"}>
                        {signedIn || userSignedIn ? "Choose" : "Sign up for"} {plan.name}
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="lp-includes-wrap">
            <h3 className="lp-includes-title">Every plan includes</h3>
            <ul className="lp-includes">
              <li>Previews sleep when nobody visits and wake on the next visit</li>
              <li>A link on each pull request</li>
              <li>Feedback pins on the preview</li>
              <li>Previews removed when the pull request closes</li>
            </ul>
          </div>
        </section>
      </div>

      <HomeApp />

      <HomeClients site={content} />

      <HomeQuotes site={content} />

      <section className="lp-section lp-faq" id="faq" aria-labelledby="lp-faq-title">
        <div className="lp-faq-intro">
          <p className="lp-kicker">FAQ</p>
          <h2 id="lp-faq-title">Questions people ask first</h2>
          <p className="lp-faq-more">
            <a href="/faq">See all questions</a>
          </p>
        </div>
        <div className="lp-faq-list">
          {homeFaqs.map((faq) => (
            <details key={faq.id}>
              <summary>{String(faq.question)}</summary>
              <RichText source={faq.answer} />
            </details>
          ))}
        </div>
      </section>

      <section className="lp-final" aria-labelledby="lp-final-title">
        <div className="lp-final-copy">
          <div className="lp-final-head">
            <div className="lp-final-text">
              <h2 id="lp-final-title">Try Mayfly on one project. No card needed.</h2>
              <p>Connect a GitHub repository. Once we approve it, your next pull request gets its own preview link.</p>
            </div>
            <div className="lp-final-actions">
              <a className="lp-btn lp-btn-lg" href={startHref}>
                Start free
              </a>
              <a className="lp-btn-ghost lp-btn-lg" href="/contact?topic=demo">
                Book a demo
              </a>
              {demoHref ? (
                <a className="lp-btn-ghost lp-btn-lg" href={demoHref}>
                  Open the live demo
                </a>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {inShell ? null : <LandingFooter signedIn={signedIn || userSignedIn} />}
      {/* The intro is not shown here: it plays on the first visit to the dashboard (/board), after sign-up. */}
    </div>
  );
}

/** The drawn repository picker in the GitHub section. */
const SHOW_REPOS = [
  { name: "frontend-app", kind: "Private", on: true },
  { name: "backend-api", kind: "Private", on: true },
  { name: "documentation", kind: "Public", on: false },
];

const DEFAULT_HOME_TITLE = String(defaultPages().home.title);

function monogram(name: string) {
  const words = name.split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word));
  return (words.slice(0, 2).map((word) => [...word][0]).join("") || "?").toUpperCase();
}

/** The app, in short. The button opens /app, which has the Android download and the iPhone steps. */
function HomeApp() {
  return (
    <div className="lp-band lp-band-getapp">
      <section className="lp-section" id="get-app" aria-labelledby="lp-getapp-title">
        <div className="lp-getapp">
          <div className="lp-getapp-copy">
            <p className="lp-kicker">App</p>
            <h2 id="lp-getapp-title">Mayfly on your phone</h2>
            <p>Open a preview, see which are awake or asleep, and keep one up for a demo, wherever you are.</p>
            <a className="lp-btn lp-btn-lg" href="/app">
              Get the app
            </a>
            <p className="lp-getapp-note">Android download, about 1 MB, and the steps for iPhone.</p>
          </div>
          <div className="lp-getapp-phone" aria-hidden="true">
            <div className="lp-getapp-screen">
              <b>Previews</b>
              {APP_ROWS.map((row) => (
                <span key={row.name} className="lp-getapp-row" data-state={row.state}>
                  <i />
                  <span>{row.name}</span>
                  <small>{row.state === "awake" ? "Awake" : "Asleep"}</small>
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** The drawn phone in the app section. */
const APP_ROWS = [
  { name: "New checkout", state: "awake" },
  { name: "Search filters", state: "asleep" },
  { name: "Dark theme", state: "asleep" },
];

/** Real clients and partners. The section stays off the home page until there is at least one. */
function HomeClients({ site }: { site: PublicSite }) {
  const clients = site.clients.filter((c) => c.sample !== true).slice(0, 4);
  if (!clients.length) return null;
  return (
    <section className="lp-section lp-clients" aria-labelledby="lp-clients-title">
      <p className="lp-kicker">Clients and partners</p>
      <h2 id="lp-clients-title">Teams we work with</h2>
      <ul className="ws-grid ws-logos" tabIndex={clients.length > 1 ? 0 : undefined} aria-label="Clients and partners">
        {clients.map((client) => (
          <li key={client.id} className="ws-card ws-logo-card">
            {typeof client.logo === "string" && client.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="ws-logo" src={mediaUrl(client.logo)} alt="" />
            ) : (
              <span className="ws-logo ws-logo-initial" aria-hidden="true">
                {monogram(String(client.name))}
              </span>
            )}
            <h3>{String(client.name)}</h3>
            {typeof client.blurb === "string" && client.blurb ? <p>{client.blurb}</p> : null}
          </li>
        ))}
      </ul>
      <a href="/clients">See our clients and partners</a>
    </section>
  );
}

type HomeQuote = { id: string; name: string; role: string; quote: string; photo?: string; tone: number };

/**
 * Real featured reviews. The section stays off the home page until there is at least one.
 * Three or more reviews drift sideways, in two rows going opposite ways from six up. One or two stand still.
 */
function HomeQuotes({ site }: { site: PublicSite }) {
  const [paused, setPaused] = useState(false);
  const quotes: HomeQuote[] = site.testimonials
    .filter((t) => t.featured === true && t.sample !== true)
    .slice(0, 8)
    .map((t, tone) => ({
      id: String(t.id),
      name: String(t.name ?? ""),
      role: [t.role, t.company].filter(Boolean).map(String).join(", "),
      quote: String(t.quote ?? ""),
      photo: typeof t.photo === "string" && t.photo ? mediaUrl(t.photo) : undefined,
      tone: tone % 4,
    }));
  if (!quotes.length) return null;
  const moving = quotes.length >= 3;
  const half = Math.ceil(quotes.length / 2);
  const rows = quotes.length >= 6 ? [quotes.slice(0, half), quotes.slice(half)] : [quotes];

  return (
    <section className="lp-section lp-quotes" aria-labelledby="lp-quotes-title">
      <p className="lp-kicker">Testimonials</p>
      <h2 id="lp-quotes-title">Real stories from people like you.</h2>
      <div className="lp-ticker" data-moving={moving ? "1" : undefined} data-paused={paused ? "1" : undefined}>
        {rows.map((row, r) => (
          <div key={r} className="lp-ticker-row" data-reverse={r === 1 ? "1" : undefined}>
            {/* The second, hidden copy of the row makes the loop seamless. */}
            <ul className="lp-ticker-track" style={{ ["--lp-ticker-time" as string]: `${row.length * 10}s` }}>
              {row.map((item) => (
                <QuoteSlide key={item.id} item={item} />
              ))}
              {moving ? row.map((item) => <QuoteSlide key={`copy-${item.id}`} item={item} copy />) : null}
            </ul>
          </div>
        ))}
      </div>
      <div className="lp-quotes-foot">
        <a className="lp-early-link" href="/testimonials">Read more reviews</a>
        {moving ? (
          <button
            type="button"
            className="lp-ticker-toggle"
            aria-label={paused ? "Play scrolling reviews" : "Pause scrolling reviews"}
            title={paused ? "Play" : "Pause"}
            onClick={() => setPaused((value) => !value)}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path d={paused ? "M8 5.5v13l10.5-6.5z" : "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"} />
            </svg>
          </button>
        ) : null}
      </div>
    </section>
  );
}

function QuoteSlide({ item, copy = false }: { item: HomeQuote; copy?: boolean }) {
  return (
    <li aria-hidden={copy ? "true" : undefined}>
      <figure className="lp-quote-card">
        <blockquote>“{item.quote}”</blockquote>
        <figcaption>
          {item.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="lp-quote-face" src={item.photo} alt="" loading="lazy" />
          ) : (
            <span className="lp-quote-face" data-tone={item.tone} aria-hidden="true">
              {monogram(item.name)}
            </span>
          )}
          <span className="lp-quote-who">
            <strong>{item.name}</strong>
            {item.role ? <small>{item.role}</small> : null}
          </span>
        </figcaption>
      </figure>
    </li>
  );
}

type MenuLink = { href: string; label: string; text: string };

/** The header reads Home, Product, Pricing, Docs, Company. */
const HOME_LINK = { href: "/", label: "Home" };

const PRODUCT_LINKS: MenuLink[] = [
  { href: "/#how", label: "How it works", text: "From pull request to preview" },
  { href: "/services", label: "Features and setup", text: "What Mayfly offers, with setup help" },
  { href: "/app", label: "Mobile app", text: "Check previews from your phone" },
  { href: "/faq", label: "FAQs", text: "Answers to common questions" },
];

/** The plain header links between the two menus. */
export const NAV_LINKS = [
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
];

/** The company pages: in the header's Company menu, and in the Company group of the phone menu. */
const COMPANY_LINKS: MenuLink[] = [
  { href: "/about", label: "About us", text: "Why Mayfly exists" },
  { href: "/blog", label: "Blog", text: "Product news and updates" },
  { href: "/contact", label: "Contact us", text: "Write to the team" },
  { href: "/careers", label: "Careers", text: "Working at Mayfly" },
];

/** Phone menu: the same pages as the header, in short groups. */
const MOBILE_GROUPS: { title: string; links: { href: string; label: string }[] }[] = [
  { title: "Product", links: [HOME_LINK, ...PRODUCT_LINKS, ...NAV_LINKS] },
  {
    title: "Company",
    links: COMPANY_LINKS.map(({ href, label }) => ({ href, label })),
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy Policy" },
      { href: "/terms", label: "Terms of Service" },
    ],
  },
];

/**
 * The site header: the same dark bar on every page (home, docs and every app page). Home passes the section in view
 * so its link is underlined; other pages point the section links back at the home page. The app passes its account
 * menu (`account`), which takes the place of Sign in / Sign up, and its own theme state so the two stay in step.
 */
export function SiteHeader({
  current = null,
  offHome = false,
  onContactPage = false,
  sticky = false,
  session,
  account,
  theme: themeProp,
  onTheme,
  menuPages,
  pagePath,
}: {
  /** The website page shown (such as "/blog"), so its menu link is marked. */
  pagePath?: string;
  current?: string | null;
  offHome?: boolean;
  onContactPage?: boolean;
  /** Home: the bar stays at the top while scrolling. Docs and the app have their own sticky bars and sidebars. */
  sticky?: boolean;
  /** Who is signed in, when the page already knows; otherwise the header asks the server itself. */
  session?: { admin: boolean; user: boolean };
  account?: ReactNode;
  theme?: "light" | "dark";
  onTheme?: (next: "light" | "dark") => void;
  /** The app's own pages, listed first in the phone menu (where the sidebar is hidden). */
  menuPages?: ReactNode;
}) {
  const [ownTheme, setOwnTheme] = useState<"light" | "dark">("light");
  const theme = themeProp ?? ownTheme;
  const [fetched, setFetched] = useState({ admin: false, user: false });
  const who = session ?? fetched;
  const [menuOpen, setMenuOpen] = useState(false);
  // The menu stays in the page while it folds away.
  const [menuShown, setMenuShown] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const foldRef = useRef<{ fold: Animation; opening: boolean } | null>(null);

  useEffect(() => {
    setOwnTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  const knowsSession = Boolean(session);
  useEffect(() => {
    if (knowsSession) return;
    let cancelled = false;
    fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
      .then((response) => response.json())
      .then((body: { signedIn?: boolean }) => {
        if (!cancelled) setFetched((prev) => ({ ...prev, admin: Boolean(body.signedIn) }));
      })
      .catch(() => {});
    fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { user?: unknown } | null) => {
        if (!cancelled) setFetched((prev) => ({ ...prev, user: Boolean(body?.user) }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [knowsSession]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // The phone menu unfolds downwards; closing folds it back up.
  useLayoutEffect(() => {
    const panel = menuRef.current;
    if (!menuShown || !panel) {
      foldRef.current = null;
      return;
    }
    const last = foldRef.current;
    // Reversing halfway starts from wherever the panel is now.
    const reversing = last !== null && last.opening !== menuOpen;
    const from = reversing ? panel.getBoundingClientRect().height : 0;
    last?.fold.cancel();
    foldRef.current = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (!menuOpen) setMenuShown(false);
      return;
    }
    const full = panel.getBoundingClientRect().height;
    const fold = panel.animate(
      menuOpen
        ? [{ height: `${from}px` }, { height: `${full}px` }]
        : [{ height: `${reversing ? from : full}px`, opacity: 1 }, { height: "0px", opacity: 0.3 }],
      { duration: menuOpen ? 250 : 200, easing: menuOpen ? "cubic-bezier(0.22, 1, 0.36, 1)" : "cubic-bezier(0.4, 0, 0.2, 1)", fill: "both" },
    );
    foldRef.current = { fold, opening: menuOpen };
    fold.onfinish = () => {
      if (menuOpen) {
        fold.cancel();
        foldRef.current = null;
      } else {
        setMenuShown(false);
      }
    };
  }, [menuOpen, menuShown]);

  function chooseTheme(next: "light" | "dark") {
    if (onTheme) {
      onTheme(next);
      return;
    }
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("mayfly-theme", next);
    } catch {
      // Storage can be blocked. The choice still applies to this page.
    }
    setOwnTheme(next);
  }

  const sectionHref = (href: string) => (offHome || onContactPage) && href.startsWith("#") ? `/${href}` : href;

  return (
    <header className="lp-nav site-header" data-sticky={sticky ? "1" : undefined}>
      <div className="lp-nav-inner">
        <div className="lp-nav-start">
          <a className="lp-brand" href="/" aria-label="Mayfly home">
            <MayflyMark className="lp-brand-mark" />
            <span>mayfly</span>
          </a>
        </div>
        <NavLinks current={current} offHome={offHome} onContactPage={onContactPage} pagePath={pagePath} />
        <div className="lp-nav-actions">
          <ThemeToggle theme={theme} onChange={chooseTheme} />
          {account ? (
            account
          ) : who.admin ? (
            <a className="lp-signin" href="/admin">
              Admin
            </a>
          ) : who.user ? (
            <a className="lp-signin" href="/board">
              Your previews
            </a>
          ) : (
            // Signed out: Sign in as a plain link and a green Start free button, so new visitors find sign up at once.
            <>
              <a className="lp-login" href="/signin">
                Sign in
              </a>
              <a className="lp-signin" href="/signin?tab=signup">
                Start free
              </a>
            </>
          )}
          <button
            type="button"
            className="lp-menu-btn"
            aria-label={menuOpen ? "Close menu" : "Menu"}
            aria-expanded={menuOpen}
            aria-controls="lp-mobile-menu"
            onClick={() => {
              setMenuShown(true);
              setMenuOpen((open) => !open);
            }}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 7h16" />
              <path d="M4 12h16" />
              <path d="M4 17h16" />
            </svg>
          </button>
        </div>
      </div>
      {menuShown ? (
        <div ref={menuRef} className="lp-mobile-fold" inert={!menuOpen}>
          <div id="lp-mobile-menu" className="lp-mobile-menu">
            {menuPages && (who.admin || who.user) ? null : (
              <nav className="lp-mobile-account" aria-label="Account">
                {who.admin ? (
                  <a className="lp-mobile-start" href="/admin">Admin</a>
                ) : who.user ? (
                  <a className="lp-mobile-start" href="/board">Your previews</a>
                ) : (
                  <>
                    <a className="lp-mobile-start" href="/signin?tab=signup">Start free</a>
                    <a href="/signin">Sign in</a>
                  </>
                )}
              </nav>
            )}
            {menuPages}
            <nav aria-label="Menu">
              {MOBILE_GROUPS.map((group) => (
                <div key={group.title}>
                  <p className="lp-mobile-group">{group.title}</p>
                  {group.links
                    // The app's own list above already has Docs.
                    .filter((link) => !(menuPages && link.href === "/docs"))
                    .map((link) => {
                      const here = pagePath ?? "";
                      const currentPage = link.href === "/" ? here === "/" : here === link.href || here.startsWith(`${link.href}/`);
                      return (
                        <a
                          key={link.href}
                          href={sectionHref(link.href)}
                          aria-current={currentPage ? "page" : undefined}
                          onClick={() => setMenuOpen(false)}
                        >
                          {link.label}
                        </a>
                      );
                    })}
                </div>
              ))}
            </nav>
          </div>
        </div>
      ) : null}
    </header>
  );
}

/** A <details> dropdown that closes on Escape, a click outside or focus moving away. */
function useDropdown() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function close(event: Event) {
      const box = ref.current;
      if (!box?.open) return;
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.contains(event.target as Node)) {
        box.open = false;
        if (event instanceof KeyboardEvent) box.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
      document.removeEventListener("focusin", close);
    };
  }, []);
  return ref;
}

/** A header menu of links. It opens on hover with a mouse, and on tap, Enter or keyboard focus otherwise. */
function NavDropdown({ label, items, pagePath }: { label: string; items: MenuLink[]; pagePath?: string }) {
  const ref = useDropdown();
  const here = (href: string) => Boolean(pagePath) && (pagePath === href || Boolean(pagePath?.startsWith(`${href}/`)));
  // With a mouse the menu is already open on hover, so a click would only shut it again.
  const hoverOpens = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  return (
    <details
      ref={ref}
      className="lp-res-dd"
      data-current={items.some((item) => here(item.href)) ? "1" : undefined}
      onMouseEnter={() => {
        if (hoverOpens() && ref.current) ref.current.open = true;
      }}
      onMouseLeave={() => {
        if (hoverOpens() && ref.current && !ref.current.matches(":focus-within")) ref.current.open = false;
      }}
    >
      <summary
        onClick={(event) => {
          // detail is 0 when Enter or Space pressed it, which should still open and close the menu.
          if (event.detail > 0 && hoverOpens()) event.preventDefault();
        }}
      >
        {label}
        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="lp-res-menu">
        {items.map((item) => (
          <a
            key={item.href}
            href={item.href}
            aria-current={here(item.href) ? "page" : undefined}
            onClick={() => {
              // A link to a part of this same page doesn't reload it, so the menu has to close itself.
              if (ref.current) ref.current.open = false;
            }}
          >
            <strong>{item.label}</strong>
            <span>{item.text}</span>
          </a>
        ))}
      </div>
    </details>
  );
}

export function NavLinks({
  current,
  onContactPage = false,
  offHome = false,
  pagePath,
}: {
  pagePath?: string;
  current?: string | null;
  onContactPage?: boolean;
  /** On a page other than home and Contact (such as checkout): section links go back to the home page. */
  offHome?: boolean;
}) {
  return (
    <nav className="lp-menu" aria-label="Site">
      <a href={HOME_LINK.href} aria-current={pagePath === "/" ? "page" : undefined}>
        {HOME_LINK.label}
      </a>
      <NavDropdown label="Product" items={PRODUCT_LINKS} pagePath={pagePath} />
      {NAV_LINKS.map((link) => {
        const here = pagePath ?? "";
        const isPage = link.href.startsWith("/") && link.href !== "/";
        const href = (onContactPage || offHome) && link.href.startsWith("#") ? `/${link.href}` : link.href;
        const onThisPage = link.href === "/" ? here === "/" : isPage && (here === link.href || here.startsWith(`${link.href}/`));
        const active = onThisPage || (!isPage && link.href !== "/" && !onContactPage && !offHome && current === link.href.slice(1));
        return (
          <a key={link.href} href={href} aria-current={active ? (onThisPage ? "page" : "location") : undefined}>
            {link.label}
          </a>
        );
      })}
      <NavDropdown label="Company" items={COMPANY_LINKS} pagePath={pagePath} />
    </nav>
  );
}

/**
 * The site footer, under every page. Signed out, the Account column offers Sign in and Sign up; signed in (as a
 * client or as the admin) it links to your previews and billing instead.
 */
const FOOTER_COLUMNS: { title: string; links: { href: string; label: string; newTab?: boolean }[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/#how", label: "How it works" },
      { href: "/services", label: "Features and setup" },
      { href: "/pricing", label: "Pricing" },
      { href: "/pricing#calculator", label: "Estimate your bill" },
      { href: "/app", label: "Mobile app" },
    ],
  },
  {
    title: "Docs",
    links: [
      { href: "/docs", label: "All docs" },
      { href: "/docs/quickstart", label: "Quickstart" },
      { href: "/docs/github-access", label: "GitHub access" },
      { href: "/docs/supported-apps", label: "Supported apps" },
      { href: "/docs/custom-domains", label: "Custom domains" },
      { href: "/faq", label: "FAQs" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/about", label: "About us" },
      { href: "/blog", label: "Blog" },
      // These two say "Who it's for" and "Use cases" until there are real entries (site-labels.tsx).
      { href: "/clients", label: "Clients and partners" },
      { href: "/testimonials", label: "Testimonials" },
      { href: "/careers", label: "Careers" },
      { href: "/contact", label: "Contact us" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/signin", label: "Sign in" },
      { href: "/signin?tab=signup", label: "Sign up" },
    ],
  },
];

/** Beside the copyright, under every group. */
const FOOTER_LEGAL = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
];

const SIGNED_IN_ACCOUNT_LINKS: { href: string; label: string; newTab?: boolean }[] = [
  { href: "/board", label: "Your previews" },
  { href: "/billing", label: "Billing" },
  { href: "/team", label: "Team" },
  { href: "/account", label: "Profile" },
];

/** Set by the app shell, which already knows whether someone is signed in, so its pages' footers match the top bar. */
export const FooterSignedInContext = createContext(false);

/**
 * The 3-minute video, in the product picture's place after someone presses "Watch Mayfly in 3 minutes". Nothing is
 * downloaded before that. It starts with sound; where the browser refuses (or on a /#video link, where nobody has
 * pressed anything) it waits for its own Play button. Ending or closing it brings the picture back.
 */
function HeroVideo({ onClose }: { onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.focus({ preventScroll: true });
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    video.parentElement?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
    if (navigator.userActivation?.isActive !== false) void video.play().catch(() => {});
    return () => video.pause();
  }, []);

  return (
    <div
      className="lp-hero-video"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !document.fullscreenElement) onClose();
      }}
    >
      <video
        ref={videoRef}
        src="/media/mayfly-intro.mp4"
        poster="/media/mayfly-intro-poster.jpg"
        preload="none"
        playsInline
        controls
        tabIndex={0}
        onEnded={() => {
          if (!document.fullscreenElement) onClose();
        }}
        aria-label="Mayfly in 3 minutes, a narrated video"
      >
        <track kind="captions" src="/media/mayfly-intro.en.vtt" srcLang="en" label="English" default />
      </video>
      <button type="button" className="lp-btn lp-hero-video-close" onClick={onClose}>
        Close video
      </button>
    </div>
  );
}

export function LandingFooter(props: { signedIn?: boolean }) {
  const shellSignedIn = useContext(FooterSignedInContext);
  const signedIn = Boolean(props.signedIn) || shellSignedIn;
  const wordRef = useRef<HTMLDivElement>(null);
  // The big name rises into place the first time it is scrolled to (globals.css, data-rise).
  // If it is already on screen when the page opens, or the page has no scripts, it just shows.
  useEffect(() => {
    const word = wordRef.current;
    if (!word) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (word.dataset.rise) word.dataset.rise = "up";
          observer.disconnect();
        } else {
          word.dataset.rise = "wait";
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(word);
    return () => observer.disconnect();
  }, []);
  const columns = signedIn
    ? FOOTER_COLUMNS.map((column) => (column.title === "Account" ? { ...column, links: SIGNED_IN_ACCOUNT_LINKS } : column))
    : FOOTER_COLUMNS;
  return (
    <footer className="lp-footer">
      <div className="lp-footer-wrap">
        <div className="lp-footer-top">
          {/* Decoration: the name behind the links, shading from mint into navy and fading into the background.
              The bright stops are see-through so the links over them stay readable. */}
          <div className="lp-footer-word" ref={wordRef} aria-hidden="true">
            <svg viewBox="50 0 3150 830" focusable="false">
              <defs>
                <linearGradient id="lp-footer-fade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="830">
                  <stop offset="0" stopColor="#c4f5e6" stopOpacity="0.1" />
                  <stop offset="0.34" stopColor="#3ddbb0" stopOpacity="0.2" />
                  <stop offset="0.62" stopColor="#2a4fae" stopOpacity="0.6" />
                  <stop offset="0.82" stopColor="#1a3072" stopOpacity="0.7" />
                  <stop offset="1" stopColor="#0b1633" stopOpacity="0" />
                </linearGradient>
              </defs>
              <text x="0" y="740" fontSize="1000" fontWeight="600" textLength="3200" lengthAdjust="spacingAndGlyphs" fill="url(#lp-footer-fade)">
                mayfly
              </text>
            </svg>
          </div>
          <nav className="lp-footer-cols" aria-label="Footer">
            {columns.map((column) => (
              <FooterGroup key={column.title} column={column} />
            ))}
          </nav>
        </div>
        <div className="lp-footer-bottom">
          <div className="lp-footer-legal">
            <p className="lp-footer-about">© {new Date().getFullYear()} Mayfly. All rights reserved.</p>
            <nav aria-label="Legal">
              {FOOTER_LEGAL.map((link) => (
                <a key={link.href} href={link.href}>{link.label}</a>
              ))}
            </nav>
          </div>
          <nav className="lp-footer-social" aria-label="Social">
            {/* No address set yet (such as the email): leave the icon out rather than show one that goes nowhere. */}
            {SOCIAL.filter((item) => item.href).map((item) => (
              <a
                key={item.id}
                href={item.href}
                {...(item.sameTab ? {} : { target: "_blank", rel: "noopener noreferrer" })}
                aria-label={item.label}
                title={item.label}
              >
                <SocialIcon id={item.id} />
              </a>
            ))}
          </nav>
        </div>
      </div>
      <BackToTop />
    </footer>
  );
}

/** A round button in the corner that returns to the top of the page, shown after scrolling down (on phones, only while scrolling back up). */
function BackToTop() {
  const ref = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const button = ref.current;
    const row = button?.parentElement?.querySelector(".lp-footer-bottom");
    if (!button || !row) return;
    const phone = window.matchMedia("(max-width: 640px)");
    let last = window.scrollY;
    const update = () => {
      const y = window.scrollY;
      const stacked = phone.matches;
      // On phones the button would sit on the text being read, so it only shows while scrolling back up. Small
      // moves are ignored, so a resting thumb doesn't make it flicker.
      if (y <= 500) setShown(false);
      else if (!stacked) setShown(true);
      else if (Math.abs(y - last) > 8) setShown(y < last);
      if (Math.abs(y - last) > 8) last = y;
      // Rise above the copyright and icons at the end of the page, so it never covers them. On phones they sit on
      // the left and leave the corner free.
      const lift = stacked ? 0 : Math.max(0, window.innerHeight - row.getBoundingClientRect().top - 8);
      button.style.setProperty("--lift", `${Math.round(lift)}px`);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <button
      ref={ref}
      type="button"
      className="lp-top"
      data-shown={shown ? "1" : undefined}
      aria-label="Back to top"
      title="Back to top"
      onClick={() => {
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        // The button hides at the top, so keyboard focus goes to the first link up there.
        document.querySelector<HTMLElement>(".site-header .lp-brand")?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
      }}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
      </svg>
    </button>
  );
}

function FooterGroup({ column }: { column: (typeof FOOTER_COLUMNS)[number] }) {
  const labels = useSiteLabels();
  return (
    <div className="lp-footer-group">
      <h2>{column.title}</h2>
      {column.links.map((link) => (
        <a key={link.href} href={link.href} {...(link.newTab ? { target: "_blank", rel: "noopener" } : {})}>
          {link.href === "/clients" ? labels.clients : link.href === "/testimonials" ? labels.testimonials : link.label}
        </a>
      ))}
    </div>
  );
}

/**
 * The footer inside the app: one quiet line. The full site footer (How it works, Who it is for, App…) is for
 * the website; inside the app it only pushed the page down.
 */
export function AppFooter() {
  return (
    <footer className="app-footer">
      <span>© {new Date().getFullYear()} Mayfly</span>
      <nav aria-label="Footer">
        <a href="/docs">Docs</a>
        <a href="/pricing">Pricing</a>
        <a href="/contact">Contact us</a>
        <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
          LinkedIn
        </a>
        <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
          Instagram
        </a>
      </nav>
    </footer>
  );
}

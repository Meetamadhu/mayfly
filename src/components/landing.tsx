"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MayflyMark } from "@/components/admin-header";
import { StateGlyph } from "@/components/previews-view";
import { CONTACT_EMAIL, CONTACT_WHATSAPP, LINKEDIN_URL, X_URL } from "@/lib/social";
import { ThemeToggle } from "@/components/theme-toggle";
import { IntroPreviewCards } from "@/components/app-onboarding";
import { RichText } from "@/components/rich-text";
import { defaultPages, defaultSite, publicSite, type PublicSite } from "@/lib/site-content";
import { mediaUrl } from "@/lib/rich-text";
import { HOURLY_RATES, PLAN_IDS, PLANS, estimateBill, formatRupees } from "@/lib/plans";
import { PlanCardDetails } from "@/components/plan-card";

/** The example on the home page: 40 pull requests a month, Standard, 3 awake hours each, open 4 days. */
const EXAMPLE = { pullRequests: 40, size: "standard" as const, hoursAwake: 3, daysOpen: 4 };

/**
 * The public home page from the design: a top bar, the headline, a picture of the Previews page in a browser
 * window (drawn with HTML, so it stays sharp), the four states a preview goes through, the life of one preview,
 * and the questions people ask first.
 */

const STATES: { tone: string; glyph: string; title: string; text: string }[] = [
  { tone: "building", glyph: "building", title: "Building", text: "A pull request opens. Mayfly builds it and posts one link on the PR." },
  { tone: "awake", glyph: "awake", title: "Awake", text: "Reviewers click the link and see the change running in seconds." },
  { tone: "asleep", glyph: "asleep", title: "Asleep", text: "When nobody has visited for a while, the preview stops. Nothing runs, nothing bills." },
  { tone: "removed", glyph: "failed", title: "Removed", text: "Merge or close the PR and the preview is deleted for you." },
];

const BUILD_FEATURES: [string, string][] = [
  [
    "A preview for every pull request",
    "Opening a pull request builds the repository’s Dockerfile and posts a preview link on the pull request. Closing or merging it removes the preview.",
  ],
  ["Sleep and wake", "Previews nobody is looking at go to sleep. Opening the link wakes the preview in a few seconds."],
  [
    "Feedback pins",
    "Reviewers drop a pin on the preview page and type a comment, and it reaches the pull request with the spot they pinned.",
  ],
  [
    "Board, admin and Cost pages",
    "One board shows every preview and its state, and the Cost page shows awake hours and an estimate of what they cost.",
  ],
  [
    "Plans and prepaid credit",
    "Sandbox, Pay as you go and Enterprise, with credit added through Razorpay in test mode. Demo pricing: nothing is charged.",
  ],
  [
    "Phone app",
    "An Android app for the board, and on iPhone and iPad Mayfly installs from Safari with Add to Home Screen, so the team can check previews from a phone.",
  ],
  [
    "Contact us and an inbox",
    "Visitors write to the team from the Contact us page; admins read, answer by email and tidy the messages on a Messages page.",
  ],
  [
    "Locked down",
    "Every GitHub webhook is checked against its signature, forks are refused, preview settings are stored encrypted, and previews open only for the signed-in team and Mayfly admins, or through a share link.",
  ],
];

const LIFE: { state: "build" | "awake" | "asleep"; share: number }[] = [
  { state: "build", share: 3 },
  { state: "awake", share: 12 },
  { state: "asleep", share: 52 },
  { state: "awake", share: 9 },
  { state: "asleep", share: 24 },
];

/** Grid columns for the timeline labels: each label starts at its tick, the last one ends at the right edge. */
function momentColumns() {
  const starts = MOMENTS.slice(0, -1).map((moment) => moment.at);
  return starts.map((at, i) => `minmax(0, ${(starts[i + 1] ?? 100) - at}fr)`).join(" ");
}

const MOMENTS: { at: number; when: string; what: string }[] = [
  { at: 0, when: "Mon 10:02", what: "Pull request #42 opens and is built in 14\u00a0s" },
  { at: 15, when: "10:30", what: "Nobody's looking, so it falls asleep" },
  { at: 67, when: "Tue 09:40", what: "A reviewer opens the link and it wakes up" },
  { at: 100, when: "Tue 16:15", what: "Merged, and the preview is gone" },
];

type SocialId = "linkedin" | "x" | "whatsapp" | "email";

/**
 * Footer icons: the social profiles, then WhatsApp and email (the same settings as the Contact us page). An icon
 * whose address isn't set yet shows as a placeholder without a link. X shows only when its URL is set.
 */
const SOCIAL: { id: SocialId; label: string; href: string; sameTab?: boolean }[] = [
  { id: "linkedin", label: "LinkedIn", href: LINKEDIN_URL },
  ...(X_URL ? [{ id: "x" as const, label: "X", href: X_URL }] : []),
  { id: "whatsapp", label: "WhatsApp", href: CONTACT_WHATSAPP ? `https://wa.me/${CONTACT_WHATSAPP}` : "" },
  { id: "email", label: "Email", href: CONTACT_EMAIL ? `mailto:${CONTACT_EMAIL}` : "", sameTab: true },
];

function SocialIcon({ id }: { id: SocialId }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", "aria-hidden": true as const };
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
 * The product, shown under the headline: the real Previews page (a screenshot with sample pull requests on Mayfly's
 * own sample repos, light and dark to match the site's theme).
 */
function ProductPicture() {
  const alt =
    "Mayfly's Previews page: five pull requests across three repositories, three awake and two asleep, each with its status, last visit, cost and an Open or Wake button.";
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
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lp-shot-img lp-shot-img-light" src="/screens/board-light.webp" width={1920} height={1140} alt={alt} fetchPriority="high" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lp-shot-img lp-shot-img-dark" src="/screens/board-dark.webp" width={1920} height={1140} alt={alt} loading="lazy" />
      </div>
    </figure>
  );
}

/**
 * True things about Mayfly in place of logos or quotes (there are none yet, and none are invented). A beta quote or
 * a measured number can join this row once Madhu has one.
 */
const PROOF: { title: string; text: string }[] = [
  { title: "Built for GitHub", text: "Installs as a GitHub App and posts one comment on each pull request, kept up to date." },
  { title: "Your Dockerfile, or ours", text: "Uses the Dockerfile in your repository, and writes one for common web apps that don\u2019t have one." },
  { title: "Asleep costs nothing", text: "Billed by the second while a preview is awake. A sleeping preview is \u20b90." },
];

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
  const usps = Array.isArray(home.usps) && home.usps.length ? (home.usps as string[]) : ["Free for one project, no card", "For teams on GitHub", "Uses your Dockerfile, or writes one"];
  const aboutVision = typeof content.pages.about.vision === "string" ? content.pages.about.vision.trim() : "";
  const vision = (typeof home.vision === "string" && home.vision.trim()) || aboutVision || "Let everyone on a team see a change working before it ships, without paying for servers that sit idle.";
  const serviceCards = content.services.filter((item) => item.published !== false).slice(0, 3);
  const customTitle = typeof home.title === "string" && home.title !== DEFAULT_HOME_TITLE ? home.title : null;
  const [live, setLive] = useState<Live>(null);
  const [signedIn, setSignedIn] = useState(false);
  // A signed-in user (not an admin) gets "Your previews" in place of Sign in / Sign up.
  const [userSignedIn, setUserSignedIn] = useState(false);
  // "Start free": straight to Create account for visitors; signed-in people go to their previews.
  const startHref = signedIn || userSignedIn ? "/board" : "/signin?tab=signup";

  // The phone app section moved to its own page; old links to /#app go there.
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


  return (
    <div className="lp" data-shell={inShell ? "1" : undefined}>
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
                    A <span className="lp-live-word">preview</span> for every pull request. It <span className="lp-sleep-word">sleeps</span> when
                    nobody&apos;s looking.
                  </>
                )}
              </h1>
            </div>
            <div className="lp-hero-actions">
              <a className="lp-video-link lp-hero-watch" href="#video">
                <span className="lp-video-link-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                    <path d="M8 5.5v13l10.5-6.5z" />
                  </svg>
                </span>
                Watch Mayfly in 3 minutes
              </a>
              <div className="lp-cta">
                <a className="lp-btn lp-btn-lg" href={startHref}>
                  Start free
                </a>
                <a className="lp-btn-ghost lp-btn-lg" href="#how">
                  See how it works
                </a>
              </div>
            </div>
            <ul className="lp-hero-facts">
              {usps.map((usp) => (
                <li key={usp}>{usp}</li>
              ))}
            </ul>
          </section>
          <div className="lp-shot-wrap lp-product-wrap">
            <ProductPicture />
            <HeroVideo />
            <details className="lp-video-summary lp-hero-video-summary">
              <summary>Read a summary</summary>
              <ol>
                <li>A pull request opens and Mayfly builds a preview.</li>
                <li>When nobody visits, the preview sleeps and costs nothing.</li>
                <li>A reviewer opens the link and the preview wakes.</li>
                <li>When the pull request is merged or closed, the preview is removed.</li>
              </ol>
            </details>
          </div>
        </div>
      </div>

      <section className="lp-proof" aria-labelledby="lp-proof-title">
        <h2 id="lp-proof-title">What Mayfly does</h2>
        <ul>
          {PROOF.map((item) => (
            <li key={item.title}>
              <b>{item.title}</b>
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="lp-section lp-vision" aria-labelledby="lp-vision-title">
        <p className="lp-kicker">The company</p>
        <h2 id="lp-vision-title">{vision}</h2>
        <p className="lp-vision-text">
          Mayfly builds a preview of each pull request, puts it to sleep when nobody visits, and wakes it on the next visit. You pay only for the hours a preview is awake.
        </p>
        <a className="lp-vision-more" href="/about" aria-label="Read more about Mayfly">
          Read more
        </a>
      </section>

      <section className="lp-section lp-services" aria-labelledby="lp-services-title">
        <div className="lp-services-head">
          <div>
            <p className="lp-kicker">What we offer</p>
            <h2 id="lp-services-title">Services</h2>
          </div>
        </div>
        <div className="lp-services-body">
          <figure className="lp-service-previews">
            <div className="onb-stage">
              <IntroPreviewCards />
            </div>
          </figure>
          <div className="lp-services-copy">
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
                      <a href={label === "Start free" ? startHref : href} aria-label={`${label}: ${String(item.name ?? "")}`}>
                        {label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </div>
      </section>

      <div className="lp-band lp-band-how">
        <section className="lp-section" id="how" aria-labelledby="lp-how-title">
          <p className="lp-kicker">Four states, four colours</p>
          <h2 id="lp-how-title">How it works</h2>
          <ol className="lp-states">
            {STATES.map((state) => (
              <li key={state.title} data-tone={state.tone}>
                <span className="lp-step-num" aria-hidden="true">
                  {STATES.indexOf(state) + 1}
                </span>
                <span className="act-icon" data-tone={state.glyph === "failed" ? "failed" : state.glyph} aria-hidden="true">
                  <StateGlyph tone={state.glyph} />
                </span>
                <h3>{state.title}</h3>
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
                  <span className="visually-hidden">{part.state === "build" ? "Building" : part.state === "awake" ? "Awake" : "Asleep"}</span>
                </span>
              ))}
              {MOMENTS.map((moment) => (
                <i key={moment.what} className="lp-tick" style={{ left: `${moment.at}%` }} />
              ))}
            </div>
            <ol className="lp-moments" style={{ ["--lp-moment-cols" as string]: momentColumns() }}>
              {MOMENTS.map((moment, index) => (
                // The last label shares the last column with the one before it, aligned to the right edge.
                <li key={moment.what} style={{ ["--lp-moment-col" as string]: Math.min(index + 1, MOMENTS.length - 1) }}>
                  <span className="lp-when">{moment.when}</span>
                  <span>{moment.what}</span>
                </li>
              ))}
            </ol>
            <p className="lp-key">
              <span>
                <i data-life="build" aria-hidden="true" /> Building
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
          {/* Old links to /#who and /#use-cases land here: who it is for, in one line. */}
          <span id="who" className="lp-anchor" aria-hidden="true" />
          <span id="use-cases" className="lp-anchor" aria-hidden="true" />
        </section>
      </div>

      <div className="lp-band lp-band-plans">
        <section className="lp-section" id="plans" aria-labelledby="lp-plans-title">
          <p className="lp-kicker">Plans</p>
          <h2 id="lp-plans-title">Pay for the hours someone is looking.</h2>
          <ul className="pr-grid">
            {PLAN_IDS.map((id) => {
              const plan = PLANS[id];
              return (
                <li key={plan.id} className="pr-card" data-plan={plan.id} data-featured={plan.id === "payg" ? "1" : undefined}>
                  <PlanCardDetails plan={plan} heading="h3" badge={plan.id === "payg" ? "Most popular" : null} />
                  {plan.id === "sandbox" ? null : (
                  <div className="pr-card-foot">
                    {plan.id === "enterprise" ? (
                      <a className="lp-btn-ghost lp-plan-cta pr-pick" href="/contact">
                        Contact sales
                      </a>
                    ) : (
                      <a className="lp-btn lp-plan-cta pr-pick" href={signedIn || userSignedIn ? "/pricing" : "/signin?tab=signup"}>
                        {signedIn || userSignedIn ? "Choose this plan" : "Sign up"}
                      </a>
                    )}
                  </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="lp-est-grid" id="estimate">
            <div className="lp-est-col">
            <h3 className="lp-includes-title">Example estimate — illustrative, not a quote</h3>
            <div className="lp-est-card">
              <div className="lp-est-row">
                <span>Mayfly · Pay as you go</span>
                <strong>{formatRupees(estimateBill(EXAMPLE).mayfly)} a month</strong>
              </div>
              <span className="lp-est-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(2, (estimateBill(EXAMPLE).mayfly / estimateBill(EXAMPLE).alwaysOn) * 100)}%` }} />
              </span>
              <div className="lp-est-row">
                <span>Previews that never sleep</span>
                <strong>{formatRupees(estimateBill(EXAMPLE).alwaysOn)} a month</strong>
              </div>
              <span className="lp-est-bar" data-kind="always" aria-hidden="true">
                <span style={{ width: "100%" }} />
              </span>
              <p className="lp-est-foot">
                Assumes {EXAMPLE.pullRequests} pull requests a month, Standard size at {formatRupees(HOURLY_RATES.standard)} per awake hour, {EXAMPLE.hoursAwake} awake hours each, and{" "}
                {EXAMPLE.daysOpen} days open. Your numbers will differ.
              </p>
            </div>
            </div>
  
            <div className="lp-includes-wrap">
              <h3 className="lp-includes-title">Every plan includes</h3>
              <ul className="lp-includes">
                <li>Previews sleep when nobody visits and wake on the next visit</li>
                <li>A link on each pull request</li>
                <li>Feedback pins on the preview</li>
                <li>Previews removed when the pull request closes</li>
              </ul>
            </div>
          </div>
        </section>
      </div>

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
            <h2 id="lp-final-title">Try Mayfly on one project. No card needed.</h2>
            <div className="lp-final-actions">
              <a className="lp-btn lp-btn-lg" href="/contact">
                Book a demo
              </a>
              {process.env.NEXT_PUBLIC_LIVE_DEMO_URL ? (
                <a className="lp-btn-ghost lp-btn-lg" href={process.env.NEXT_PUBLIC_LIVE_DEMO_URL}>
                  Open the live demo
                </a>
              ) : null}
            </div>
          </div>
          <p>Connect a GitHub repository and your next pull request gets its own preview link.</p>
          <div className="lp-build">
            <ul className="lp-build-list" aria-label="What Mayfly does today">
              {BUILD_FEATURES.map(([title, text]) => (
                <li key={title}>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {inShell ? null : <LandingFooter signedIn={signedIn || userSignedIn} />}
      {/* The intro is not shown here: it plays on the first visit to the dashboard (/board), after sign-up. */}
    </div>
  );
}

const DEFAULT_HOME_TITLE = String(defaultPages().home.title);

/** Mock reviews for the home page until a real customer can be named. */
const MOCK_TESTIMONIALS = [
  {
    id: "mock-1",
    name: "Asha Raman",
    role: "Engineering lead",
    company: "Cedar Labs",
    quote: "Our reviewers open the preview link straight from the pull request. We stopped scheduling walkthrough calls just to show a change.",
  },
  {
    id: "mock-2",
    name: "Rohan Mehta",
    role: "Product designer",
    company: "Northline Studio",
    quote: "I can check spacing and copy on a real page before anything is merged, and pin feedback right where it belongs.",
  },
  {
    id: "mock-3",
    name: "Meera Iyer",
    role: "QA engineer",
    company: "Harbor Retail",
    quote: "Testing each change on its own preview means bugs are found before they reach staging.",
  },
];

/** Mock clients and partners for the home page until a real team can be named. */
const MOCK_CLIENTS: { id: string; name: string; kind: "client" | "partner"; blurb: string; logo: string }[] = [
  { id: "mock-client-1", name: "Cedar Labs", kind: "client", blurb: "A product team that reviews every pull request on its own preview.", logo: "" },
  { id: "mock-client-2", name: "Harbor Retail", kind: "client", blurb: "Testers check each change before it reaches staging.", logo: "" },
  { id: "mock-client-3", name: "Northwind Apps", kind: "client", blurb: "A small team that pays only for the hours its previews are awake.", logo: "" },
  { id: "mock-partner-1", name: "Northline Studio", kind: "partner", blurb: "A design agency that shares preview links for sign-off.", logo: "" },
  { id: "mock-partner-2", name: "Linea Hosting", kind: "partner", blurb: "A hosting partner for teams that want previews close to their apps.", logo: "" },
  { id: "mock-partner-3", name: "Fieldwork Community", kind: "partner", blurb: "A developer community that runs workshops on pull request previews.", logo: "" },
];

function monogram(name: string) {
  const words = name.split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word));
  return (words.slice(0, 2).map((word) => [...word][0]).join("") || "?").toUpperCase();
}

/** Drop a trailing card so every row on the home page is a pair. */
function fullRows<T>(items: T[]) {
  return items.slice(0, items.length - (items.length % 2));
}

/** Real clients and partners when they exist; otherwise the mock set, labelled as samples. */
function HomeClients({ site }: { site: PublicSite }) {
  const real = site.clients.filter((c) => c.sample !== true).slice(0, 6);
  const sample = real.length === 0;
  const items = sample
    ? MOCK_CLIENTS
    : real.map((client) => ({
        id: client.id,
        name: String(client.name),
        kind: client.kind === "client" || !client.kind ? "client" : "partner",
        blurb: typeof client.blurb === "string" ? client.blurb : "",
        logo: typeof client.logo === "string" ? client.logo : "",
      }));
  const shown = fullRows(items).slice(0, 4);
  return (
    <section className="lp-section lp-clients" aria-labelledby="lp-clients-title">
      {sample ? null : <p className="lp-kicker">Clients and partners</p>}
      <h2 id="lp-clients-title">{sample ? "Testimonials" : "Teams we work with"}</h2>
      {/* Mock data must never pass as real customers: a short note, and a label on each card. */}
      {sample ? <p className="lp-sample-note">Sample names, shown until real clients and partners are added.</p> : null}
      <ul className="ws-grid ws-logos">
        {shown.map((item) => (
          <li key={item.id} className="ws-card ws-logo-card">
            {sample ? <span className="ws-sample">Sample</span> : null}
            {item.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="ws-logo" src={mediaUrl(item.logo)} alt="" />
            ) : (
              <span className="ws-logo ws-logo-initial" aria-hidden="true">
                {monogram(item.name)}
              </span>
            )}
            <h3>{item.name}</h3>
            {item.blurb ? <p>{item.blurb}</p> : null}
          </li>
        ))}
      </ul>
      {sample ? null : <a href="/clients">See our clients and partners</a>}
    </section>
  );
}

/** Real featured reviews when they exist; otherwise the mock set, labelled as samples. */
function HomeQuotes({ site }: { site: PublicSite }) {
  const real = site.testimonials.filter((t) => t.featured === true && t.sample !== true).slice(0, 4);
  const sample = real.length === 0;
  const quotes = sample ? fullRows(MOCK_TESTIMONIALS) : fullRows(real);
  return (
    <section className="lp-section lp-quotes" aria-labelledby="lp-quotes-title">
      {sample ? null : <p className="lp-kicker">What customers say</p>}
      <h2 id="lp-quotes-title">{sample ? "Reviews" : "What customers say"}</h2>
      {sample ? <p className="lp-sample-note">Sample reviews, shown until real customer reviews are added.</p> : null}
      <div className="ws-grid ws-quotes">
        {quotes.map((item) => (
          <figure key={item.id} className="ws-card ws-quote" data-sample={sample ? "1" : undefined}>
            {sample ? <span className="ws-sample">Sample review</span> : null}
            <blockquote>“{String(item.quote)}”</blockquote>
            <figcaption>
              <span>
                <strong>{String(item.name)}</strong>
                {item.company || item.role ? <small>{[item.role, item.company].filter(Boolean).map(String).join(", ")}</small> : null}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
      {sample ? null : <a href="/testimonials">Read more reviews</a>}
    </section>
  );
}

/** Primary header links. About us and FAQs sit here; the other company pages sit in the Company menu. */
export const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About us" },
  { href: "/services", label: "Services" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
  { href: "/faq", label: "FAQs" },
];

/** About us in the header: a dropdown like Company's, with the About page and its main sections. */
const ABOUT_LINKS = [
  { href: "/about", label: "About Mayfly", text: "Who we are and what we build" },
  { href: "/about#ws-story", label: "Our story", text: "Why Mayfly was built" },
  { href: "/about#ws-mission", label: "Mission and values", text: "What we work toward" },
  { href: "/about#ws-team", label: "Leadership", text: "The people behind Mayfly" },
  { href: "/about#ws-achievements", label: "Milestones", text: "What we have done so far" },
];

/** Company pages in the header menu, on desktop and on a phone. About us and FAQs are header links. */
const COMPANY_LINKS = [
  { href: "/blog", label: "Blog", text: "Product news and updates" },
  { href: "/contact", label: "Contact us", text: "Write to the team" },
  { href: "/clients", label: "Clients and partners", text: "Teams we work with" },
  { href: "/testimonials", label: "Testimonials", text: "What customers say" },
  { href: "/careers", label: "Careers", text: "Open roles" },
  { href: "/app", label: "Phone app", text: "Mayfly on your phone" },
];

/** Phone menu: the same pages as the header, in short groups. */
const MOBILE_GROUPS: { title: string; links: { href: string; label: string }[] }[] = [
  { title: "Pages", links: NAV_LINKS },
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
          {/* Phones: the theme switch sits beside the logo (the one with the other buttons is hidden there). */}
          <div className="lp-nav-theme-mobile">
            <ThemeToggle theme={theme} onChange={chooseTheme} />
          </div>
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
            // Sign in and Sign up in one dropdown, so the header has room.
            <AccountDropdown />
          )}
          <button
            type="button"
            className="lp-menu-btn"
            aria-label={menuOpen ? "Close menu" : "Menu"}
            aria-expanded={menuOpen}
            aria-controls="lp-mobile-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {menuOpen ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>
      {menuOpen ? (
        <div id="lp-mobile-menu" className="lp-mobile-menu">
          {menuPages}
          <nav aria-label="Menu">
            {MOBILE_GROUPS.map((group) => (
              <div key={group.title}>
                <p className="lp-mobile-group">{group.title}</p>
                {group.links
                  .filter((link) => !(menuPages && (link.href === "/docs" || link.href === "/pricing")))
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
            {menuPages && (who.admin || who.user) ? null : who.admin ? (
              <a href="/admin">Admin</a>
            ) : who.user ? (
              <a href="/board">Your previews</a>
            ) : (
              <>
                <a href="/signin">Sign in</a>
                <a href="/signin?tab=signup">Sign up</a>
              </>
            )}
          </nav>
          <div className="lp-mobile-menu-row">
            <span className="lp-mobile-menu-label">Theme</span>
            <ThemeToggle theme={theme} onChange={chooseTheme} />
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

/** Signed out: one "Sign in" button that opens Sign in and Sign up. Closes on Escape, outside click or Tab away. */
function AccountDropdown() {
  const ref = useDropdown();
  return (
    <details ref={ref} className="lp-account-dd">
      <summary className="lp-signin">
        Sign in
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="lp-account-menu">
        <a href="/signin">
          <strong>Sign in</strong>
          <span>Welcome back</span>
        </a>
        <a href="/signin?tab=signup">
          <strong>Sign up</strong>
          <span>Free for one project, no card</span>
        </a>
      </div>
    </details>
  );
}

function NavDropdown({ label, items, pagePath }: { label: string; items: { href: string; label: string; text: string }[]; pagePath?: string }) {
  const ref = useDropdown();
  const here = (href: string) => Boolean(pagePath) && (pagePath === href || Boolean(pagePath?.startsWith(`${href}/`)));
  // Desktop uses a fine pointer, so the menu opens on hover. A click would toggle it shut again.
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
      onFocus={() => {
        if (hoverOpens() && ref.current) ref.current.open = true;
      }}
    >
      <summary
        onClick={(event) => {
          if (hoverOpens()) event.preventDefault();
        }}
      >
        {label}
        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="lp-res-menu">
        {items.map((item) => (
          <a key={item.href} href={item.href} aria-current={here(item.href) ? "page" : undefined}>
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
      {NAV_LINKS.map((link) => {
        const here = pagePath ?? "";
        const isPage = link.href.startsWith("/") && link.href !== "/";
        const href = (onContactPage || offHome) && link.href.startsWith("#") ? `/${link.href}` : link.href;
        const onThisPage = link.href === "/" ? here === "/" : isPage && (here === link.href || here.startsWith(`${link.href}/`));
        const active = onThisPage || (!isPage && link.href !== "/" && !onContactPage && !offHome && current === link.href.slice(1));
        if (link.href === "/about") return <NavDropdown key={link.href} label={link.label} items={ABOUT_LINKS} pagePath={pagePath} />;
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
      { href: "/services", label: "Services" },
      { href: "/pricing", label: "Pricing" },
      { href: "/app", label: "Phone app" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/about", label: "About us" },
      { href: "/blog", label: "Blog" },
      { href: "/clients", label: "Clients and partners" },
      { href: "/testimonials", label: "Testimonials" },
      { href: "/careers", label: "Careers" },
      { href: "/faq", label: "FAQs" },
      { href: "/contact", label: "Contact us" },
    ],
  },
  {
    title: "Resources",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/pricing#calculator", label: "Estimate your bill" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy Policy" },
      { href: "/terms", label: "Terms of Service" },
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

const SIGNED_IN_ACCOUNT_LINKS: { href: string; label: string; newTab?: boolean }[] = [
  { href: "/board", label: "Your previews" },
  { href: "/billing", label: "Billing" },
];

/** Set by the app shell, which already knows whether someone is signed in, so its pages' footers match the top bar. */
export const FooterSignedInContext = createContext(false);

/** Remembers, in this browser, that the intro has played once. */
const INTRO_SEEN_KEY = "mayfly-intro-played";

function introSeen() {
  try {
    return window.localStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markIntroSeen() {
  try {
    window.localStorage.setItem(INTRO_SEEN_KEY, "1");
  } catch {}
}

/**
 * The intro plays once over the hero picture, the first time this browser opens the home page, then the picture is
 * shown with a "Watch the video" button. Later visits start on the picture and don't download the video until that
 * button is pressed. Browsers may block sound until someone unmutes. Reduced motion waits for Play. Old links to
 * /#video still play it.
 */
function HeroVideo() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const finished = useRef(false);
  const playing = useRef(false);
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(true);
  const [needsPlay, setNeedsPlay] = useState(false);
  const [done, setDone] = useState(false);

  function showPicture() {
    finished.current = true;
    playing.current = false;
    markIntroSeen();
    setDone(true);
    const video = videoRef.current;
    if (video) {
      video.loop = false;
      video.pause();
    }
    wrapRef.current?.parentElement?.setAttribute("data-video", "done");
    setActive(false);
    setMuted(false);
    setNeedsPlay(false);
  }

  /** "Watch the video" on the picture: back to the video, from the start, with sound. */
  function replay() {
    const video = videoRef.current;
    if (!video) return;
    finished.current = false;
    wrapRef.current?.parentElement?.removeAttribute("data-video");
    setDone(false);
    try {
      video.currentTime = 0;
    } catch {}
    void playVideo(true);
  }

  async function playVideo(fromGesture: boolean) {
    const video = videoRef.current;
    if (!video || finished.current || video.ended) return;
    if (playing.current && !video.paused && !fromGesture) return;
    playing.current = true;
    setActive(true);
    setNeedsPlay(false);
    video.loop = false;
    // Browsers only autoplay when the video starts muted. A click can start with sound.
    video.muted = !fromGesture;
    try {
      await video.play();
    } catch {
      video.muted = true;
      try {
        await video.play();
      } catch {
        playing.current = false;
        setActive(false);
        setNeedsPlay(true);
        return;
      }
    }
    if (!fromGesture && video.muted) {
      video.muted = false;
      if (video.paused) {
        video.muted = true;
        try {
          await video.play();
        } catch {
          playing.current = false;
          setActive(false);
          setNeedsPlay(true);
          return;
        }
      }
    }
    setMuted(video.muted);
  }

  useEffect(() => {
    const wrap = wrapRef.current;
    const video = videoRef.current;
    const observed = wrap?.parentElement ?? wrap;
    if (!wrap || !video || !observed) return;
    video.loop = false;
    video.muted = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const asked = window.location.hash === "#video";
    if (asked) wrap.scrollIntoView({ block: "center" });
    if (introSeen() && !asked) {
      showPicture();
    } else if (reduce && !asked) {
      setNeedsPlay(true);
    } else {
      void playVideo(false);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (finished.current || video.ended) return;
        const visible = entries.some((entry) => entry.isIntersecting);
        if (!visible) {
          if (!video.paused) video.pause();
          return;
        }
        if (playing.current && video.paused) void playVideo(false);
      },
      { threshold: [0] },
    );
    observer.observe(observed);
    return () => {
      observer.disconnect();
      video.pause();
    };
  }, []);

  return (
    <>
    <div className="lp-hero-video" id="video" ref={wrapRef} data-active={active ? "1" : undefined}>
      <video
        ref={videoRef}
        src="/media/mayfly-intro.mp4"
        poster="/media/mayfly-intro-poster.jpg"
        preload="none"
        muted
        playsInline
        controls={active}
        loop={false}
        onEnded={showPicture}
        onPlaying={markIntroSeen}
        aria-label="Mayfly in 3 minutes, a narrated video"
      />
      {needsPlay ? (
        <button type="button" className="lp-video-play" onClick={() => void playVideo(true)}>
          <span className="lp-video-play-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
          </span>
          <span className="lp-video-play-text">
            Play video
            <small>3:02 · with sound</small>
          </span>
        </button>
      ) : null}
      {muted && active ? (
        <button
          type="button"
          className="lp-hero-unmute"
          onClick={() => {
            const video = videoRef.current;
            if (!video) return;
            video.muted = false;
            setMuted(false);
            void video.play().catch(() => {});
          }}
        >
          Unmute
        </button>
      ) : null}
    </div>
    {done ? (
      <button type="button" className="lp-hero-replay" onClick={replay}>
        <span className="lp-hero-replay-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
            <path d="M8 5.5v13l10.5-6.5z" />
          </svg>
        </span>
        Watch the video <small>3:02</small>
      </button>
    ) : null}
    </>
  );
}

export function LandingFooter(props: { signedIn?: boolean }) {
  const shellSignedIn = useContext(FooterSignedInContext);
  const signedIn = Boolean(props.signedIn) || shellSignedIn;
  const columns = signedIn
    ? FOOTER_COLUMNS.map((column) => (column.title === "Account" ? { ...column, links: SIGNED_IN_ACCOUNT_LINKS } : column))
    : FOOTER_COLUMNS;
  return (
    <footer className="lp-footer">
      <div className="lp-footer-inner lp-footer-grid">
        <div className="lp-footer-about">
          <a className="lp-footer-brand" href="/" aria-label="Mayfly home">
            <MayflyMark className="lp-footer-brand-mark" />
            <span>mayfly</span>
          </a>
          <p>A preview for every pull request. It sleeps when nobody&apos;s looking.</p>
        </div>
        <nav className="lp-footer-cols" aria-label="Footer">
          {columns.map((column) => (
            <div key={column.title}>
              <h2>{column.title}</h2>
              {column.links.map((link) => (
                <a key={link.href} href={link.href} {...(link.newTab ? { target: "_blank", rel: "noopener" } : {})}>
                  {link.label}
                </a>
              ))}
            </div>
          ))}
        </nav>
      </div>
      <div className="lp-footer-bottom">
        <span className="ws-footer-legal">
          <span>© {new Date().getFullYear()} Mayfly</span>
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
        </span>
        <nav className="lp-footer-social" aria-label="Social">
          {SOCIAL.map((item) =>
            item.href ? (
              <a
                key={item.id}
                href={item.href}
                {...(item.sameTab ? {} : { target: "_blank", rel: "noopener noreferrer" })}
                aria-label={item.label}
                title={item.label}
              >
                <SocialIcon id={item.id} />
              </a>
            ) : (
              // No address set yet (such as the email): leave the icon out rather than show one that goes nowhere.
              null
            ),
          )}
        </nav>
      </div>
    </footer>
  );
}

/**
 * The footer inside the app: one quiet line. The full site footer (How it works, Who it is for, Phone app…) is for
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
      </nav>
    </footer>
  );
}

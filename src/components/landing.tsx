"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MayflyMark } from "@/components/admin-header";
import { StateGlyph } from "@/components/previews-view";
import { CONTACT_EMAIL, CONTACT_WHATSAPP, GITHUB_URL, LINKEDIN_URL, X_URL } from "@/lib/social";
import { ThemeToggle } from "@/components/theme-toggle";
import { HOURLY_RATES, PLAN_IDS, PLANS, estimateBill, formatRupees, planLines } from "@/lib/plans";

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
  { tone: "asleep", glyph: "asleep", title: "Asleep", text: "After a quiet half hour the preview stops. Nothing runs, nothing bills." },
  { tone: "removed", glyph: "failed", title: "Removed", text: "Merge or close the PR and the preview is deleted for you." },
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

type SocialId = "github" | "linkedin" | "x" | "whatsapp" | "email";

/**
 * Footer icons: the social profiles, then WhatsApp and email (the same settings as the Contact us page). An icon
 * whose address isn't set yet shows as a placeholder without a link. X shows only when its URL is set.
 */
const SOCIAL: { id: SocialId; label: string; href: string; sameTab?: boolean }[] = [
  { id: "linkedin", label: "LinkedIn", href: LINKEDIN_URL },
  { id: "github", label: "GitHub", href: GITHUB_URL },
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
  if (id === "github") {
    return (
      <svg {...common} fill="currentColor">
        <path d="M12 .5C5.73.5.75 5.48.75 11.76c0 4.97 3.22 9.18 7.69 10.66.56.1.77-.24.77-.54 0-.27-.01-1.15-.02-2.09-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.68.08-.68 1.13.08 1.72 1.16 1.72 1.16 1 .1.72 2.64 2.72 1.9.08-.74.39-1.25.71-1.54-2.5-.28-5.12-1.25-5.12-5.56 0-1.23.44-2.23 1.16-3.02-.12-.28-.5-1.43.11-2.98 0 0 .95-.3 3.1 1.15a10.7 10.7 0 0 1 2.82-.38c.96 0 1.92.13 2.82.38 2.15-1.45 3.1-1.15 3.1-1.15.61 1.55.23 2.7.11 2.98.72.79 1.16 1.79 1.16 3.02 0 4.32-2.63 5.27-5.14 5.55.4.35.76 1.03.76 2.08 0 1.5-.01 2.71-.01 3.08 0 .3.2.65.77.54A11.02 11.02 0 0 0 23.25 11.76C23.25 5.48 18.27.5 12 .5z" />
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
 * Who uses Mayfly: each role, what it does with Mayfly (Madhu's copy, Dec 2026) and the part of Mayfly that does it.
 * The icon is a small line drawing for the role.
 */
const ROLES: { who: string; text: string; feature: string; icon: string[] }[] = [
  {
    who: "Developers",
    text: "Open a pull request and get a live preview without setting anything up \u2014 no install, no extra tooling.",
    feature: "Link posted on the PR",
    icon: ["M8 8 4 12l4 4", "M16 8l4 4-4 4", "M13.5 6l-3 12"],
  },
  {
    who: "Reviewers, product managers and clients",
    text: "Open one link and see the real change running, on a laptop or a phone, instead of reading a diff or looking at screenshots.",
    feature: "Team password",
    icon: ["M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z", "M12 9.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z"],
  },
  {
    who: "Designers",
    text: "Check how a change really looks, mobile layouts included, and pin a comment on the exact spot that looks wrong.",
    feature: "Feedback pins",
    icon: ["M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z", "M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"],
  },
  {
    who: "QA and testers",
    text: "Test each pull request on its own preview, not on one shared staging server where changes get mixed together.",
    feature: "A preview per pull request",
    icon: ["M9 11.5l2.2 2.2L15.5 9.5", "M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"],
  },
  {
    who: "Team leads and admins",
    text: "Keep a preview awake for a demo, remove old ones, start a preview of any branch and catch up on recent activity.",
    feature: "Keep-preview label",
    icon: ["M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20a6.5 6.5 0 0 1 13 0", "M16 4.3a3.5 3.5 0 0 1 0 6.4", "M18.5 14.2A6.5 6.5 0 0 1 21.5 20"],
  },
  {
    who: "Managers",
    text: "See on the Cost page how much sleeping previews save, and set limits so spend stays predictable.",
    feature: "Cost page",
    icon: ["M4 20V10", "M10 20V4", "M16 20v-7", "M3 20h18"],
  },
];


/**
 * The Previews page as it really looks: a screenshot of Mayfly with sample pull requests on its own sample repos
 * (public/screens, light and dark to match the site's theme). It replaces a hand-drawn mock-up whose address, people
 * and numbers didn't exist.
 */
function PreviewsPicture() {
  const alt =
    "Mayfly's Previews page: five pull requests across three repositories, three awake and two asleep, each with its status, last visit, cost and an Open or Wake button.";
  return (
    <figure className="lp-shot lp-shot-real">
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
    </figure>
  );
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

export function Landing() {
  const [live, setLive] = useState<Live>(null);
  const [signedIn, setSignedIn] = useState(false);
  // A signed-in user (not an admin) gets "Your previews" in place of Sign in / Sign up.
  const [userSignedIn, setUserSignedIn] = useState(false);
  // "Start with Sandbox": straight to Create account for visitors; signed-in people go to their previews.
  const startHref = signedIn || userSignedIn ? "/board" : "/signin?new=1";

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
    <main className="lp">
      <a className="lp-skip" href="#lp-title">
        Skip to content
      </a>
      <SiteHeader current={currentSection} sticky session={{ admin: signedIn, user: userSignedIn }} />

      <div className="lp-hero-band">
      <section className="lp-hero2" aria-labelledby="lp-title">
        <p className="lp-badge">
          <i aria-hidden="true" />
          <span>{live && live.up > 0 ? liveBadge(live) : "Preview environments for pull requests"}</span>
        </p>
        <h1 id="lp-title">
          A <span className="lp-live-word">preview</span> for every pull request. It <span className="lp-sleep-word">sleeps</span> when
          nobody&apos;s looking.
        </h1>
        <p className="lp-lede2">
          Mayfly builds a preview of each pull request, puts it to sleep when nobody visits, and wakes it on the next
          visit. You pay only for the hours a preview is awake.
        </p>
        <div className="lp-cta">
          <a className="lp-btn lp-btn-lg" href={startHref}>
            Start with Sandbox
          </a>
          <a className="lp-btn-ghost lp-btn-lg" href="#how">
            See how it works
          </a>
        </div>
        <a className="lp-watch-link" href="#video">
          <span className="lp-watch-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
          </span>
          Watch Mayfly in 3 minutes
        </a>
        <ul className="lp-hero-facts">
          <li>Free for one project, no card</li>
          <li>For teams on GitHub</li>
          <li>Uses your Dockerfile, or writes one</li>
        </ul>
      </section>
      </div>

      <div className="lp-shot-wrap">
        <PreviewsPicture />
      </div>

      <section className="lp-section lp-video" id="video" aria-labelledby="lp-video-title">
        <p className="lp-kicker">Watch</p>
        <h2 id="lp-video-title">Mayfly in 3 minutes</h2>
        <IntroVideo />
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
                <span key={index} data-life={part.state} style={{ flexGrow: part.share }} />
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
              <span data-life="build" /> building <span data-life="awake" /> awake <span data-life="asleep" /> asleep{" "}
              <span data-life="removed" /> removed
            </p>
          </figure>
        </section>
      </div>

      <div className="lp-band lp-band-uses">
        <section className="lp-section" id="who" aria-labelledby="lp-who-title">
          {/* Old links to /#use-cases land here too. */}
          <span id="use-cases" className="lp-anchor" aria-hidden="true" />
          <p className="lp-kicker">Who it is for</p>
          <h2 id="lp-who-title">Everyone who needs to see the change</h2>
          <ul className="lp-uses lp-roles">
            {ROLES.map((role) => (
              <li key={role.who}>
                <span className="lp-role-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    {role.icon.map((d) => (
                      <path key={d} d={d} />
                    ))}
                  </svg>
                </span>
                <h3>{role.who}</h3>
                <p>{role.text}</p>
                <span className="lp-use-feature">{role.feature}</span>
              </li>
            ))}
          </ul>
          <p className="lp-who-note">
            <strong>Best fit:</strong> small and mid-size teams that work on GitHub. A Dockerfile in the repository is used as it is, and Mayfly writes one for common web apps that don&apos;t have one.
          </p>
        </section>
      </div>

      <div className="lp-band lp-band-plans">
        <section className="lp-section" id="plans" aria-labelledby="lp-plans-title">
          <p className="lp-kicker">Plans</p>
          <h2 id="lp-plans-title">Pay for the hours someone is looking.</h2>
          <p className="lp-app-lede">
            Idle previews sleep and cost nothing, so you pay only while a preview is awake, billed by the second.
          </p>
          <ul className="lp-plans">
            {PLAN_IDS.map((id) => {
              const plan = PLANS[id];
              return (
                <li key={plan.id} data-plan={plan.id}>
                  {plan.id === "payg" ? <span className="lp-plan-badge">Most popular</span> : null}
                  <h3>{plan.name}</h3>
                  <p className="lp-plan-price">
                    {plan.id === "payg" ? (
                      <>
                        <span>from</span> <strong>{formatRupees(HOURLY_RATES.small)}</strong> <span>{plan.per}</span>
                      </>
                    ) : (
                      <>
                        <strong>{plan.price}</strong> <span>{plan.per}</span>
                      </>
                    )}
                  </p>
                  <p className="lp-plan-blurb">{plan.blurb}</p>
                  <ul>
                    {planLines(plan).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  {plan.id === "enterprise" ? (
                    <a className="lp-btn-ghost lp-plan-cta" href="/contact" target="_blank" rel="noopener">
                      Contact sales
                    </a>
                  ) : plan.id === "payg" ? (
                    <a className="lp-btn lp-plan-cta" href={signedIn || userSignedIn ? "/pricing" : "/signin?new=1"}>
                      {signedIn || userSignedIn ? "Choose this plan" : "Sign up"}
                    </a>
                  ) : (
                    <a className="lp-btn-ghost lp-plan-cta" href={startHref}>
                      Start free
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="lp-est-grid" id="estimate">
            <div className="lp-est-card">
              <p className="lp-est-kicker">Example estimate — illustrative, not a quote</p>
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
                Assumes {EXAMPLE.pullRequests} pull requests a month, Standard size at ₹3 per awake hour, {EXAMPLE.hoursAwake} awake hours each, and{" "}
                {EXAMPLE.daysOpen} days open. Your numbers will differ.
              </p>
            </div>
  
            <div className="lp-includes-wrap">
              <h3 className="lp-includes-title">Every plan includes</h3>
              <ul className="lp-includes">
                <li>A link on each pull request</li>
                <li>Feedback pins on the preview</li>
                <li>Previews removed when the pull request closes</li>
              </ul>
              <p className="lp-est-foot">
                Plan limits apply when a new preview would start. Previews already running are never stopped by a plan change.
              </p>
            </div>
          </div>
          <a className="lp-btn lp-btn-lg lp-plans-cta" href="/pricing#calculator">
            Estimate your bill
          </a>
        </section>
      </div>

      <div className="lp-band lp-band-app">
        <section className="lp-section" id="app" aria-labelledby="lp-app-title">
          <p className="lp-kicker">Android and iPhone</p>
          <h2 id="lp-app-title">Mayfly on your phone.</h2>
          <p className="lp-app-lede">
            For the reviewers, designers, testers and managers who check or approve work on the go: open a preview, see
            which are awake or asleep, and keep one up for a demo. Developers can keep using the website, which does
            everything the app does.
          </p>
          <div className="lp-app">
            <aside className="lp-app-get" aria-labelledby="lp-app-get-title">
              <h3 id="lp-app-get-title">Get the app</h3>
              <p>Opens full screen, like any other app, and keeps itself up to date: every improvement to Mayfly shows up the next time you open it.</p>
              <div className="lp-app-ways">
                <div className="lp-app-way">
                  <h4>Android</h4>
                  <a className="lp-btn lp-btn-lg" href="/downloads/mayfly.apk" download="Mayfly.apk">
                    Download for Android
                  </a>
                  <p className="lp-app-small">APK, about 1 MB. Android asks once to allow installs from your browser.</p>
                </div>
                <div className="lp-app-way lp-app-ios" aria-labelledby="lp-app-ios-title">
                  <h4 id="lp-app-ios-title">iPhone and iPad</h4>
                  <p className="lp-app-small">No download needed. Add Mayfly to your home screen from Safari:</p>
                  <ol>
                    <li>Open this page in <strong>Safari</strong>.</li>
                    <li>
                      Tap <strong>Share</strong>{" "}
                      <svg className="lp-ios-share" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
                        <path d="M6 11H5v10h14V11h-1" />
                      </svg>
                    </li>
                    <li>
                      Tap <strong>Add to Home Screen</strong>.
                    </li>
                  </ol>
                </div>
              </div>
            </aside>
          </div>
        </section>
      </div>

      <section className="lp-section lp-faq" id="faq" aria-labelledby="lp-faq-title">
        <p className="lp-kicker">FAQ</p>
        <h2 id="lp-faq-title">Questions people ask first</h2>
        <details>
          <summary>Which pull requests get a preview?</summary>
          <p>
            Pull requests on the repositories an admin has allowed. Pull requests from forks don&apos;t, to keep the
            server safe.
          </p>
        </details>
        <details>
          <summary>How long does a preview stay up?</summary>
          <p>
            Until the pull request is merged or closed, or its lifetime runs out. Admins choose the lifetime for each
            repository, and a <code>keep-preview</code> label keeps one open.
          </p>
        </details>
        <details>
          <summary>What does it cost?</summary>
          <p>
            Only the time a preview is awake, from ₹3 an hour for a Standard preview, billed by the second. Asleep
            previews are free, and the Sandbox includes 30 awake hours a month (see <a href="#plans">Plans</a>).
          </p>
        </details>
        <details>
          <summary>Can I keep previews private?</summary>
          <p>Yes. Set a team password and preview links ask for it once. Signed-in admins are never asked.</p>
        </details>
        <details>
          <summary>Where can I try it?</summary>
          <p>
            Open the dashboard to see the previews that are up now, or sign in as an admin to try a pull request
            without going to GitHub.
          </p>
        </details>
      </section>

      <section className="lp-final" aria-labelledby="lp-final-title">
        <div className="lp-final-copy">
          <h2 id="lp-final-title">Try Mayfly on one project. No card needed.</h2>
          <p>Connect a GitHub repository and your next pull request gets its own preview link.</p>
          <div className="lp-final-actions">
            <a className="lp-btn lp-btn-lg" href={startHref}>
              Start with Sandbox
            </a>
            <a className="lp-btn-ghost lp-btn-lg" href="/docs">
              Read the docs
            </a>
          </div>
        </div>
        {/* The same example month as the dashboard picture at the top: ₹184 saved, 68% less than always on. */}
        <figure className="lp-final-saved" aria-label="Example: ₹184 saved in a month">
          <figcaption>Saved this month · example</figcaption>
          <b>₹184</b>
          <div className="lp-final-bar">
            <span>Always awake</span>
            <span>₹270</span>
            <i style={{ width: "100%" }} data-tone="always" />
          </div>
          <div className="lp-final-bar">
            <span>With Mayfly</span>
            <span>₹86</span>
            <i style={{ width: "32%" }} data-tone="mayfly" />
          </div>
        </figure>
      </section>

      <LandingFooter signedIn={signedIn || userSignedIn} />
      {/* The intro is not shown here: it plays on the first visit to the dashboard (/board), after sign-up. */}
    </main>
  );
}

/** The top-bar menu, one rounded bar of plain links. Also used on the Contact us page. */
export const NAV_LINKS = [
  { href: "#how", label: "How it works" },
  { href: "#who", label: "Who it is for" },
  { href: "#plans", label: "Plans" },
  { href: "/docs", label: "Docs" },
  { href: "/contact", label: "Contact us" },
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
}: {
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
        <NavLinks current={current} offHome={offHome} onContactPage={onContactPage} />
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
            <>
              {/* Signing in the first time creates the account, so both go to the same page. */}
              <a className="lp-login" href="/signin">
                Sign in
              </a>
              <a className="lp-signin" href="/signin?new=1">
                Sign up
              </a>
            </>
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
            {/* In the app, Docs is already among its pages above. */}
            {NAV_LINKS.filter((link) => !(menuPages && link.href === "/docs")).map((link) => (
              <a
                key={link.href}
                href={sectionHref(link.href)}
                onClick={() => setMenuOpen(false)}
                {...(link.href === "/contact" && !onContactPage ? { target: "_blank", rel: "noopener" } : {})}
              >
                {link.label}
              </a>
            ))}
            {menuPages && (who.admin || who.user) ? null : who.admin ? (
              <a href="/admin">Admin</a>
            ) : who.user ? (
              <a href="/board">Your previews</a>
            ) : (
              <>
                <a href="/signin">Sign in</a>
                <a href="/signin?new=1">Sign up</a>
              </>
            )}
          </nav>
          <div className="lp-mobile-menu-row">
            <ThemeToggle theme={theme} onChange={chooseTheme} />
          </div>
        </div>
      ) : null}
    </header>
  );
}

export function NavLinks({
  current,
  onContactPage = false,
  offHome = false,
}: {
  current?: string | null;
  onContactPage?: boolean;
  /** On a page other than home and Contact (such as checkout): section links go back to the home page. */
  offHome?: boolean;
}) {
  return (
    <nav className="lp-menu" aria-label="Home page sections">
      {NAV_LINKS.map((link) => {
        const isContact = link.href === "/contact";
        const isPage = link.href.startsWith("/");
        const href = (onContactPage || offHome) && !isPage ? `/${link.href}` : link.href;
        const active = isContact ? onContactPage : !isPage && !onContactPage && !offHome && current === link.href.slice(1);
        return (
          <a
            key={link.href}
            href={href}
            aria-current={active ? (isContact ? "page" : "location") : undefined}
            {...(isContact && !onContactPage ? { target: "_blank", rel: "noopener" } : {})}
          >
            {link.label}
          </a>
        );
      })}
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
      { href: "/#who", label: "Who it is for" },
      { href: "/#plans", label: "Plans" },
      { href: "/#app", label: "Get the app" },
    ],
  },
  {
    title: "Help",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/#faq", label: "Questions" },
      { href: "/#estimate", label: "Estimate your bill" },
      { href: "/contact", label: "Contact us", newTab: true },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/signin", label: "Sign in" },
      { href: "/signin?new=1", label: "Sign up" },
      { href: "/pricing", label: "Pricing" },
    ],
  },
];

const SIGNED_IN_ACCOUNT_LINKS: { href: string; label: string; newTab?: boolean }[] = [
  { href: "/board", label: "Your previews" },
  { href: "/billing", label: "Billing" },
  { href: "/pricing", label: "Pricing" },
];

/** Set by the app shell, which already knows whether someone is signed in, so its pages' footers match the top bar. */
export const FooterSignedInContext = createContext(false);

/** The 3-minute intro. Nothing downloads until someone presses play; it never plays by itself. */
function IntroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  return (
    <div className="lp-video-frame" data-started={started ? "1" : undefined}>
      <video
        ref={ref}
        src="/media/mayfly-intro.mp4"
        poster="/media/mayfly-intro-poster.jpg"
        preload="none"
        playsInline
        controls={started}
        onPlay={() => setStarted(true)}
        aria-label="Mayfly in 3 minutes, a narrated video"
      />
      {started ? null : (
        <button
          type="button"
          className="lp-video-play"
          onClick={() => {
            setStarted(true);
            void ref.current?.play().catch(() => {});
          }}
        >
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
      )}
    </div>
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
        <span>© {new Date().getFullYear()} Mayfly</span>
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
 * The footer inside the app: one quiet line. The full site footer (How it works, Who it is for, Get the app…) is for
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

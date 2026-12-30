"use client";

import { SIZE_INFO, hourlyRate } from "@/lib/sizes";
import { formatHours } from "@/lib/cost-view";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  BuildLog,
  cardState,
  estimatedCost,
  FailureSummary,
  formatAgo,
  formatEstMoney,
  matchesBoardFilter,
  previewHref,
  statePillLabel,
  type BoardFilter,
  type CardState,
} from "@/components/board-parts";
import type { PreviewResources } from "@/lib/resources";
import type { Environment, Overview } from "@/lib/types";

/**
 * The Previews page as designed: four number cards, tabs, and a table of pull requests with one main action
 * each (Open, Wake, Logs) and the rest in a "…" menu. On phones the table becomes a list of rows.
 */

export type PreviewSort = "visit" | "newest" | "expiring";
export const SORT_LABELS: Record<PreviewSort, string> = {
  visit: "Last visit",
  newest: "Newest",
  expiring: "Ends soonest",
};

export function sortPreviews(list: Environment[], sort: PreviewSort) {
  const time = (iso: string | null | undefined) => {
    const value = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(value) ? value : 0;
  };
  return [...list].sort((a, b) => {
    if (sort === "newest") return time(b.createdAt) - time(a.createdAt);
    if (sort === "expiring") return (time(a.expiresAt) || Infinity) - (time(b.expiresAt) || Infinity);
    return time(b.lastActiveAt) - time(a.lastActiveAt);
  });
}

// ── Number cards ────────────────────────────────────────────────────────────────────────────────────────────────

function minutes(ms: number) {
  return Math.max(1, Math.round(ms / 60_000));
}

/** "sleeps in 6–18 min" for the awake previews, from each one's last visit and its own sleep time. */
export function sleepsInRange(envs: Environment[], fallbackSleepSeconds: number, now: number) {
  const left = envs
    .filter((env) => cardState(env) === "running" && !(env.keepAwakeUntil && Date.parse(env.keepAwakeUntil) > now))
    .map((env) => Date.parse(env.lastActiveAt) + (env.sleepSeconds ?? fallbackSleepSeconds) * 1000 - now)
    .filter((ms) => Number.isFinite(ms) && ms > 0);
  if (left.length === 0) return null;
  const low = minutes(Math.min(...left));
  const high = minutes(Math.max(...left));
  return low === high ? `sleeps in ${low} min` : `sleeps in ${low}–${high} min`;
}

/** "usually 14 s" from the previews' last build times. */
export function usualBuild(envs: Environment[]) {
  const times = envs.map((env) => env.buildMs).filter((ms): ms is number => typeof ms === "number" && ms > 0);
  if (times.length === 0) return null;
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const seconds = Math.max(1, Math.round(median / 1000));
  return seconds >= 120 ? `usually ${Math.round(seconds / 60)} min` : `usually ${seconds} s`;
}

export function PreviewStats({ overview, current, now }: { overview: Overview | null; current: Environment[]; now: number }) {
  const currency = overview?.currency ?? overview?.config.currency ?? "₹";
  const awake = current.filter((env) => cardState(env) === "running").length;
  const asleep = current.filter((env) => cardState(env) === "sleeping").length;
  const building = current.filter((env) => cardState(env) === "building").length;
  const usage = overview?.usage;
  const total = (usage?.awakeSeconds ?? 0) + (usage?.asleepSeconds ?? 0);
  const percent = total > 0 ? Math.round(((usage?.asleepSeconds ?? 0) / total) * 100) : null;
  const saved = overview?.savedEstimate ?? 0;
  // The demo is free for visitors, so it never adds to awake or saved time. Say so when it's all there is.
  const demoKey = overview?.config.demo ?? null;
  const onlyDemo = Boolean(demoKey) && current.length > 0 && current.every((env) => `${env.repository}#${env.prNumber}` === demoKey);

  const cards: { id: string; icon: "running" | "sleeping" | "building" | "savings"; label: string; value: string; hint: string | null }[] = [
    {
      id: "awake",
      icon: "running",
      label: "Awake",
      value: String(awake),
      hint: overview ? sleepsInRange(current, overview.config.sleepSeconds, now) : null,
    },
    { id: "asleep", icon: "sleeping", label: "Asleep", value: String(asleep), hint: asleep > 0 ? "wake on next visit" : null },
    { id: "building", icon: "building", label: "Building", value: String(building), hint: usualBuild(current) },
    {
      id: "saved",
      icon: "savings",
      label: "Saved this month",
      value: overview ? formatEstMoney(saved, currency) : "…",
      hint: percent !== null && percent > 0 ? `${percent}% vs always on` : onlyDemo ? "the demo isn't counted" : null,
    },
  ];

  // One quiet line of figures rather than four icon cards: the numbers are what matter, and a row of identical
  // stat tiles is the most generic dashboard pattern there is.
  return (
    <section className="pv-summary" aria-label="Summary">
      {cards.map((card) => (
        <p key={card.id} className="pv-sum" data-tone={card.id}>
          <strong className="pv-sum-value">{overview ? card.value : "…"}</strong>{" "}
          <span className="pv-sum-label">{card.id === "saved" ? "saved this month" : card.label.toLowerCase()}</span>
          {card.hint ? <span className="pv-sum-hint">{card.hint}</span> : null}
        </p>
      ))}
    </section>
  );
}

/** The four state symbols from the design: a ring (awake), a moon (asleep), a dashed ring (building), an arrow (saved). */
export function StateGlyph({ tone }: { tone: string }) {
  const common = { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": true as const };
  if (tone === "asleep")
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="currentColor" />
      </svg>
    );
  if (tone === "building")
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
        <circle cx="12" cy="12" r="7" strokeDasharray="5.5 3.5" />
      </svg>
    );
  if (tone === "saved")
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 5v13M6.5 12.5 12 18l5.5-5.5" />
      </svg>
    );
  if (tone === "time")
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="8" />
        <path d="M12 7.5V12l3 2" />
      </svg>
    );
  if (tone === "failed" || tone === "removed")
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
        <path d="M7 7l10 10M17 7 7 17" />
      </svg>
    );
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="2.8" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
}

// ── Table ───────────────────────────────────────────────────────────────────────────────────────────────────────

const AVATAR_TONES = ["blue", "orange", "violet", "teal", "pink", "amber"] as const;

/** A repository's letter and colour: the same repository always gets the same ones. */
export function repoAvatar(repository: string) {
  const name = repository.split("/").pop() ?? repository;
  let hash = 0;
  for (const char of repository) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { letter: (name.match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase(), tone: AVATAR_TONES[hash % AVATAR_TONES.length] };
}

function expiresSoon(env: Environment, now: number, demo: boolean) {
  if (!matchesBoardFilter(env, "expiring", now, demo ? `${env.repository}#${env.prNumber}` : null)) return null;
  const left = Date.parse(env.expiresAt) - now;
  if (left < 60 * 60 * 1000) return `Ends in ${Math.max(1, Math.round(left / 60_000))} min`;
  return `Ends in ${Math.round(left / 3_600_000)} h`;
}

type RowProps = {
  env: Environment;
  now: number;
  demo: boolean;
  signedIn: boolean;
  /** A signed-in client: these are their own previews, which they may extend. */
  client?: boolean;
  busy: boolean;
  currency: string;
  costPerHour: number;
  resources?: PreviewResources;
  measured: boolean;
  onAdminAction: (env: Environment, action: "sleep" | "extend" | "destroy") => void;
  onShowHistory: (env: Environment) => void;
  onPickAuthor: (login: string) => void;
};

function RowMenu({ env, signedIn, client, busy, state, onAdminAction, onShowHistory }: Pick<RowProps, "env" | "signedIn" | "client" | "busy" | "onAdminAction" | "onShowHistory"> & { state: CardState }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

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

  // The list is placed on the screen, not in the table, whose edges would cut it off: under the button, or above it
  // when there is no room below. It follows the button when the page or the table scrolls.
  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const list = listRef.current;
      const button = ref.current?.querySelector("button");
      if (!list || !button) return;
      const at = button.getBoundingClientRect();
      const below = at.bottom + 4;
      const fits = below + list.offsetHeight <= window.innerHeight - 8;
      list.style.top = `${fits ? below : at.top - 4 - list.offsetHeight}px`;
      list.style.left = `${Math.max(8, at.right - list.offsetWidth)}px`;
    }
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className="pv-menu" ref={ref}>
      <button
        type="button"
        className="pv-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More for PR #${env.prNumber}`}
        onClick={() => setOpen((value) => !value)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="19" cy="12" r="1.9" />
        </svg>
      </button>
      {open ? (
        <div className="pv-menu-list" role="menu" ref={listRef}>
          <button type="button" role="menuitem" onClick={act(() => onShowHistory(env))}>
            History
          </button>
          {client && !signedIn && state !== "destroying" ? (
            <button type="button" role="menuitem" onClick={act(() => onShowHistory(env))}>
              Extend time
            </button>
          ) : null}
          {signedIn ? (
            <>
              <button type="button" role="menuitem" disabled={busy || state !== "running"} onClick={act(() => onAdminAction(env, "sleep"))}>
                Put to sleep
              </button>
              <button type="button" role="menuitem" disabled={busy} onClick={act(() => onAdminAction(env, "extend"))}>
                Extend by 4 h
              </button>
              <button type="button" role="menuitem" className="danger" disabled={busy} onClick={act(() => onAdminAction(env, "destroy"))}>
                Remove
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PreviewRow(props: RowProps) {
  const { env, now, demo, signedIn, busy, currency, costPerHour, resources, measured, onShowHistory, onPickAuthor } = props;
  const [showLog, setShowLog] = useState(false);
  const state = cardState(env);
  const href = previewHref(env.url);
  const ends = expiresSoon(env, now, demo);
  const cost = env.usage ? estimatedCost(env.usage.awakeSeconds, hourlyRate(env, costPerHour)) : null;
  // People know a pull request by its title and who opened it; the number comes after.
  const title = demo ? "Demo preview" : env.title?.trim() || `PR #${env.prNumber}`;

  let action: ReactNode;
  if (state === "failed") {
    action = signedIn ? (
      <button type="button" className="pv-act pv-act-logs" aria-expanded={showLog} onClick={() => setShowLog((value) => !value)}>
        {showLog ? "Hide logs" : "Logs"}
      </button>
    ) : (
      <a className="pv-act pv-act-logs" href="/signin?tab=admin">
        Logs
      </a>
    );
  } else if (state === "building" || state === "destroying") {
    action = (
      <button type="button" className="pv-act pv-act-logs" onClick={() => onShowHistory(env)}>
        {state === "building" ? "Progress" : "Removing…"}
      </button>
    );
  } else if (state === "sleeping") {
    action = href ? (
      <a className="pv-act pv-act-wake" href={href}>
        Wake
      </a>
    ) : (
      <button type="button" className="pv-act pv-act-wake" disabled>
        Wake
      </button>
    );
  } else {
    action = href ? (
      <a className="pv-act pv-act-open" href={href}>
        Open
      </a>
    ) : (
      <button type="button" className="pv-act pv-act-open" disabled>
        Open
      </button>
    );
  }

  return (
    <>
      <tr className="pv-row" data-state={state}>
        <td className="pv-cell-pr">
          <div className="pv-pr">
          <span className="pv-pr-text">
            <button type="button" className="pv-title" onClick={() => onShowHistory(env)} title="Show history">
              {title}
            </button>
            <span className="pv-sub">
              {env.author ? (
                <>
                  <button type="button" className="pv-author" onClick={() => onPickAuthor(env.author!.toLowerCase())} title={`Only @${env.author}'s previews`}>
                    @{env.author}
                  </button>
                  {" · "}
                </>
              ) : null}
              {env.repository} · <span className="pv-sub-branch" title={env.branch}>{env.branch}</span> · #{env.prNumber}
            </span>
          </span>
          <span className="pv-pill pv-pill-mobile" data-state={state} aria-hidden="true">
            <StatusIcon state={state} />
            {statePillLabel(state)}
          </span>
          </div>
        </td>
        <td className="pv-cell-status">
          <span className="pv-pill" data-state={state}>
            <StatusIcon state={state} />
            {statePillLabel(state)}
          </span>
          {state === "running" && resources ? (
            <span className="pv-usage">
              CPU {Math.round(resources.cpuPercent)}% ·{" "}
              {resources.memLimitBytes ? `${Math.round(resources.memUsedBytes / 1048576)} / ${Math.round(resources.memLimitBytes / 1048576)} MB` : `${Math.round(resources.memUsedBytes / 1048576)} MB`}
            </span>
          ) : state === "running" && measured ? (
            <span className="pv-usage">Measuring…</span>
          ) : null}
        </td>
        <td className="pv-cell-size">{SIZE_INFO[env.size ?? "standard"]?.label ?? "Standard"}</td>
        <td className="pv-cell-awake">
          {env.usage && env.usage.awakeSeconds > 0 ? (
            <>
              {formatHours(env.usage.awakeSeconds)}
              <span className="pv-awake-word"> awake</span>
            </>
          ) : (
            "—"
          )}
        </td>
        <td className="pv-cell-visit">
          <span>{formatAgo(env.lastActiveAt, now)}</span>
          {ends ? <span className="pv-ends">{ends}</span> : null}
        </td>
        <td className="pv-cell-cost">{cost === null ? "—" : formatEstMoney(cost, currency)}</td>
        <td className="pv-cell-action">
          {action}
          <RowMenu env={env} signedIn={signedIn} client={props.client && !demo} busy={busy} state={state} onAdminAction={props.onAdminAction} onShowHistory={onShowHistory} />
        </td>
      </tr>
      {state === "failed" && env.error ? (
        <tr className="pv-detail-row">
          <td colSpan={7}>
            <FailureSummary error={env.error} signedIn={signedIn} />
            {showLog && signedIn ? <BuildLog error={env.error} /> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function StatusIcon({ state }: { state: CardState }) {
  const common = { className: "pv-pill-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (state === "sleeping")
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
      </svg>
    );
  if (state === "running")
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3.5" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
      </svg>
    );
  if (state === "building" || state === "destroying")
    return (
      <svg {...common} className="pv-pill-icon pv-pill-spin">
        <path d="M20 12a8 8 0 1 1-8-8" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M10.3 4.2 2.7 17.5A2 2 0 0 0 4.4 20.5h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  );
}

export function PreviewsTable(
  props: Omit<RowProps, "env" | "demo" | "resources"> & {
    previews: Environment[];
    demoKey: string | null;
    resourcesFor: (env: Environment) => PreviewResources | undefined;
  },
) {
  const { previews, demoKey, resourcesFor, ...rest } = props;
  // A column that says the same thing on every row ("Standard", or "—" before anything has been awake) only adds
  // noise, so it's left out until the rows differ.
  const hideSize = new Set(previews.map((env) => env.size ?? "standard")).size <= 1;
  const hideAwake = previews.every((env) => !(env.usage && env.usage.awakeSeconds > 0));
  return (
    <div className="pv-table-wrap">
      <table className="pv-table" data-hide-size={hideSize || undefined} data-hide-awake={hideAwake || undefined}>
        <thead>
          <tr>
            <th scope="col">Preview</th>
            <th scope="col">Status</th>
            <th scope="col" className="pv-th-size">Size</th>
            <th scope="col" className="pv-th-awake">Awake time</th>
            <th scope="col">Last visit</th>
            <th scope="col" className="pv-th-cost">Cost</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {previews.map((env) => (
            <PreviewRow
              key={env.id}
              env={env}
              demo={demoKey === `${env.repository}#${env.prNumber}`}
              resources={resourcesFor(env)}
              {...rest}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChipTick() {
  return (
    <svg className="pv-tab-tick" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

// ── Tabs, Filters, Sort ─────────────────────────────────────────────────────────────────────────────────────────

export const TABS: [BoardFilter, string][] = [
  ["all", "All"],
  ["building", "Building"],
  ["awake", "Awake"],
  ["asleep", "Asleep"],
  ["expiring", "Ending soon"],
];

export function PreviewTabs({ value, counts, onChange, active = true, extra }: { value: BoardFilter; counts: Partial<Record<BoardFilter, number>>; onChange: (next: BoardFilter) => void; active?: boolean; extra?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);

  // On a narrow screen the tabs scroll sideways: fade the right edge while more are hidden there.
  useEffect(() => {
    const list = ref.current;
    if (!list) return;
    const update = () => setAtEnd(list.scrollLeft + list.clientWidth >= list.scrollWidth - 4);
    update();
    list.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      list.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <div className="pv-tabs" role="tablist" aria-label="Show previews" ref={ref} data-at-end={atEnd ? "1" : undefined}>
      {TABS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active && value === id}
          className="pv-tab"
          onClick={(event) => {
            onChange(id);
            event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
          }}
        >
          {active && value === id ? <ChipTick /> : null}
          {label}
          {id === "all" || counts[id] ? <span className="pv-tab-count">{counts[id] ?? 0}</span> : null}
        </button>
      ))}
      {extra}
    </div>
  );
}

/** A small popover anchored to a button, closed by Escape or a click outside. */
export function Popover({ label, children, align = "end" }: { label: ReactNode; children: (close: () => void) => ReactNode; align?: "start" | "end" }) {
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
  return (
    <div className="pv-pop" ref={ref}>
      <button type="button" className="pv-pop-btn" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {label}
      </button>
      {open ? (
        <div className="pv-pop-panel" data-align={align}>
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

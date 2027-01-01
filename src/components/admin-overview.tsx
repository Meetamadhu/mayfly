"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { AdminIcon, type AdminIconName } from "@/components/admin-frame";
import { cardState, previewHref, statePillLabel, type CardState } from "@/components/board-parts";
import { repoAvatar } from "@/components/previews-view";
import type { AdminDashboard } from "@/lib/admin-dashboard";
import { formatMoneyShort } from "@/lib/cost-view";
import type { Environment } from "@/lib/types";

/** The top half of the admin dashboard: how many previews there are, the previews themselves, and what sleeping saves. CSS prefix `mo-`. */

type Savings = AdminDashboard["savings"];
export type SavingsRange = "month" | "days";

export const STATE_ICON: Record<CardState, AdminIconName> = { running: "play", sleeping: "moon", building: "build", failed: "alert", destroying: "x" };

/** Running totals from the first day shown, so the gap between the lines at the end is what was saved. */
export function savingsSeries(savings: Savings, range: SavingsRange, now: number) {
  const month = new Date(now).toISOString().slice(0, 7);
  const days = range === "month" ? savings.days.filter((day) => day.day.startsWith(month)) : savings.days;
  let spend = 0;
  let without = 0;
  const points = days.map((day) => {
    spend += day.spend;
    without += day.alwaysOn;
    return { day: day.day, spend, without };
  });
  return { points, spend, without, saved: without - spend, share: without > 0 ? Math.round(((without - spend) / without) * 100) : 0 };
}

const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function StateTiles({ previews, savings, now }: { previews: Environment[] | null; savings: Savings; now: number }) {
  const count = (state: CardState) => (previews ?? []).filter((env) => cardState(env) === state).length;
  const show = (n: number) => (previews ? n.toLocaleString("en-IN") : "–");
  const tiles: { state: string; icon: AdminIconName; n: number; label: string; href: string }[] = [
    { state: "all", icon: "layers", n: previews?.length ?? 0, label: "Previews now", href: "/admin?tab=previews" },
    { state: "running", icon: "play", n: count("running"), label: "Awake", href: "/admin?tab=previews&show=awake" },
    { state: "sleeping", icon: "moon", n: count("sleeping"), label: "Asleep", href: "/admin?tab=previews&show=asleep" },
    { state: "building", icon: "build", n: count("building"), label: "Building", href: "/admin?tab=previews" },
  ];
  const { points, saved, share } = savingsSeries(savings, "days", now);
  const top = Math.max(1e-9, ...points.map((point) => point.without - point.spend));
  const line = points.map((point, i) => `${(i / Math.max(1, points.length - 1)) * 100},${30 - ((point.without - point.spend) / top) * 26}`).join(" L");
  return (
    <section className="mo-tiles" aria-label="Previews and savings">
      {tiles.map((tile, i) => (
        <a key={tile.state} className="mo-tile" data-state={tile.state} href={tile.href} style={{ "--i": i } as CSSProperties}>
          <span className="mo-tile-i"><AdminIcon name={tile.icon} /></span>
          <span>
            <strong>{show(tile.n)}</strong>
            {tile.label}
          </span>
        </a>
      ))}
      <a className="mo-tile mo-tile-saved" data-state="saved" href="/cost" style={{ "--i": 4 } as CSSProperties}>
        <span className="mo-tile-i"><AdminIcon name="db" /></span>
        <span>
          <strong>{formatMoneyShort(saved, savings.currency)}</strong>
          Saved, last 31 days
        </span>
        {share > 0 ? <em>{share}% less</em> : null}
        {saved > 0 && points.length > 1 ? (
          <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
            <path d={`M${line} L100,32 L0,32 Z`} />
          </svg>
        ) : null}
      </a>
    </section>
  );
}

// ---------- The previews ----------

type Filter = "all" | Exclude<CardState, "destroying">;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "running", label: "Awake" },
  { id: "sleeping", label: "Asleep" },
  { id: "building", label: "Building" },
  { id: "failed", label: "Failed" },
];
type Sort = "visited" | "newest" | "name";
const VIEW_KEY = "mayfly-admin-previews-view";
const SHOWN = 6;

/** "4 min ago": short enough to sit beside the commit on a card. */
function brief(iso: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} days ago`;
}

function Shot({ env, state }: { env: Environment; state: CardState }) {
  const [broken, setBroken] = useState(false);
  const avatar = repoAvatar(env.repository);
  if (state === "building") {
    return (
      <div className="mo-shot" data-kind="building">
        <span>Building {env.sha.slice(0, 7)}</span>
        <i />
      </div>
    );
  }
  // Only previews compared with production have a real picture (visual-diff.ts). The others show their name.
  if (env.visual && !env.visual.problem && !broken) {
    return (
      <div className="mo-shot" data-kind="picture">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/environments/${encodeURIComponent(env.id)}/visual/preview`} alt="" loading="lazy" onError={() => setBroken(true)} />
      </div>
    );
  }
  return (
    <div className="mo-shot" data-tone={avatar.tone} aria-hidden="true">
      <b>{avatar.letter}</b>
      <span>{env.repository.split("/").pop()}</span>
    </div>
  );
}

export function ActivePreviews({ previews, demoKey, error, now }: {
  previews: Environment[] | null;
  demoKey: string;
  error: string | null;
  now: number;
}) {
  const all = previews ?? [];
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("visited");
  const [view, setView] = useState<"grid" | "list">("grid");
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "list") setView("list");
    } catch {
      // Storage is blocked: cards it is.
    }
  }, []);
  function choose(next: "grid" | "list") {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not remembered, still shown.
    }
  }

  const filters = FILTERS.map((item) => ({ ...item, n: item.id === "all" ? all.length : all.filter((env) => cardState(env) === item.id).length })).filter((item) => item.id !== "failed" || item.n > 0);
  // The last failed preview can go while its filter is on.
  const on = filters.some((item) => item.id === filter) ? filter : "all";
  const visited = (env: Environment) => env.lastActiveAt ?? env.updatedAt;
  const matching = all
    .filter((env) => on === "all" || cardState(env) === on)
    .sort((a, b) =>
      sort === "newest" ? b.createdAt.localeCompare(a.createdAt)
      : sort === "name" ? a.repository.localeCompare(b.repository) || a.prNumber - b.prNumber
      : visited(b).localeCompare(visited(a)));
  const shown = matching.slice(0, SHOWN);

  return (
    <section className="md-card mo-previews" aria-labelledby="mo-previews">
      <div className="md-head">
        <h2 id="mo-previews">Current previews</h2>
        {all.length ? (
          <div className="mo-tools">
            <label className="mo-sort">
              <span className="md-sr">Sort by</span>
              <select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
                <option value="visited">Last visited</option>
                <option value="newest">Newest</option>
                <option value="name">Repository</option>
              </select>
            </label>
            <div className="mo-view" role="group" aria-label="Layout">
              <button type="button" aria-label="Cards" aria-pressed={view === "grid"} onClick={() => choose("grid")}><AdminIcon name="grid" /></button>
              <button type="button" aria-label="List" aria-pressed={view === "list"} onClick={() => choose("list")}><AdminIcon name="menu" /></button>
            </div>
          </div>
        ) : null}
        <a className="md-link" href="/admin?tab=previews">{matching.length > SHOWN ? `View all ${matching.length}` : "View all"}<AdminIcon name="next" /></a>
      </div>
      {error ? <p className="md-muted" role="alert">{error}</p> : null}
      {!previews ? (
        error ? null : <p className="md-muted" role="status">Loading previews…</p>
      ) : !all.length ? (
        <p className="md-empty">Nothing is running right now. Open a pull request, or use Open a preview above.</p>
      ) : (
        <>
          <div className="mo-chips" role="group" aria-label="Show">
            {filters.map((item) => (
              <button key={item.id} type="button" aria-pressed={on === item.id} onClick={() => setFilter(item.id)}>
                {item.label}
                <span>{item.n}</span>
              </button>
            ))}
          </div>
          {shown.length ? (
            <ul className="mo-envs" data-view={view}>
              {shown.map((env, i) => {
                const state = cardState(env);
                const key = `${env.repository} #${env.prNumber}`;
                const demo = demoKey === `${env.repository}#${env.prNumber}`;
                const details = `/admin?tab=previews&find=${encodeURIComponent(key)}`;
                const href = previewHref(env.url, { from: "admin" });
                const opens = Boolean(href) && (state === "running" || state === "sleeping");
                return (
                  <li key={env.id} className="mo-env" data-state={state} style={{ "--i": i } as CSSProperties}>
                    <div className="mo-env-head">
                      <a href={details} title={`${key}: details and history`}>
                        <b>{demo ? "Demo preview" : `PR #${env.prNumber}`}</b>
                        <small>{env.repository}</small>
                      </a>
                      <span className="mo-state"><AdminIcon name={STATE_ICON[state]} />{statePillLabel(state)}</span>
                    </div>
                    <p className="mo-branch" title={env.branch}><AdminIcon name="branch" /><span>{env.branch}</span></p>
                    <Shot env={env} state={state} />
                    <p className="mo-facts">
                      <span title="Commit">{env.sha.slice(0, 7)}</span>
                      <span>{env.lastActiveAt ? `Visited ${brief(env.lastActiveAt, now)}` : `Opened ${brief(env.createdAt, now)}`}</span>
                    </p>
                    <div className="mo-go">
                      {opens ? (
                        <a className="mo-open" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${state === "sleeping" ? "Wake up" : "Open"} ${demo ? "the demo preview" : key} in a new tab`}>
                          <AdminIcon name={state === "sleeping" ? "play" : "open"} />
                          {state === "sleeping" ? "Wake up" : "Open preview"}
                        </a>
                      ) : (
                        <a className="mo-open" data-quiet="1" href={details} aria-label={`${state === "failed" ? "See what went wrong with" : "Details for"} ${key}`}>
                          <AdminIcon name="file" />
                          {state === "failed" ? "See why" : "Details"}
                        </a>
                      )}
                      {demo ? null : (
                        <a className="mo-more" href={`https://github.com/${env.repository}/pull/${env.prNumber}`} target="_blank" rel="noopener noreferrer" aria-label={`Pull request ${key} on GitHub, in a new tab`} title="Pull request on GitHub">
                          <AdminIcon name="pull" />
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="md-empty">No previews like that right now.</p>
          )}
        </>
      )}
    </section>
  );
}

// ---------- What sleeping saves ----------

const PAD = { left: 46, right: 12, top: 14, bottom: 26 };
const HEIGHT = 210;

/** A round number a little above the highest point, in three steps. */
function niceStep(max: number) {
  const raw = Math.max(max, 0.03) / 3;
  const unit = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((n) => n * unit).find((n) => n >= raw)!;
}
const axis = (n: number, currency: string) => `${currency}${n >= 1000 ? `${Number((n / 1000).toFixed(1))}K` : Number(n.toFixed(2))}`;

function SavingsChart({ points, currency }: { points: ReturnType<typeof savingsSeries>["points"]; currency: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, entry.contentRect.width)));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const last = points.length - 1;
  const step = niceStep(points[last].without);
  const max = step * 3;
  const x = (i: number) => PAD.left + (last ? i / last : 0.5) * (width - PAD.left - PAD.right);
  const y = (n: number) => PAD.top + (1 - n / max) * (HEIGHT - PAD.top - PAD.bottom);
  const path = (key: "spend" | "without") => points.map((point, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(point[key]).toFixed(1)}`).join("");
  const floor = y(0);
  const ticks = last > 3 ? [0, Math.round(last / 3), Math.round((last * 2) / 3), last] : points.map((_, i) => i);
  const shown = at === null ? null : points[Math.min(at, last)];

  function point(event: PointerEvent<SVGSVGElement>) {
    const left = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setAt(Math.max(0, Math.min(last, Math.round(((left - PAD.left) / Math.max(1, width - PAD.left - PAD.right)) * last))));
  }
  function key(event: KeyboardEvent<SVGSVGElement>) {
    const move = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!move) return;
    event.preventDefault();
    setAt((now) => Math.max(0, Math.min(last, (now ?? last) + move)));
  }

  return (
    <div className="mo-chart" ref={box}>
      <svg width={width} height={HEIGHT} role="img" tabIndex={0} aria-label="Cost so far, with Mayfly and if previews never slept. Use the arrow keys to read each day." onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
        <defs>
          <linearGradient id="mo-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--mo-with)" stopOpacity="0.38" />
            <stop offset="1" stopColor="var(--mo-with)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map((n) => (
          <g key={n}>
            <line className="mo-grid" x1={PAD.left} x2={width - PAD.right} y1={y(step * n)} y2={y(step * n)} />
            <text x={PAD.left - 8} y={y(step * n) + 4} textAnchor="end">{axis(step * n, currency)}</text>
          </g>
        ))}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={HEIGHT - 6} textAnchor={last === 0 ? "middle" : i === 0 ? "start" : i === last ? "end" : "middle"}>{shortDay(points[i].day)}</text>
        ))}
        <path d={`${path("spend")}L${x(last)},${floor}L${x(0)},${floor}Z`} fill="url(#mo-fill)" />
        <path className="mo-line" data-line="without" d={path("without")} />
        <path className="mo-line" data-line="with" d={path("spend")} />
        {shown ? <line className="mo-cross" x1={x(Math.min(at!, last))} x2={x(Math.min(at!, last))} y1={PAD.top} y2={floor} /> : null}
        {(["without", "spend"] as const).map((name) => (
          <circle key={name} className="mo-dot" data-line={name === "spend" ? "with" : "without"} cx={x(shown ? Math.min(at!, last) : last)} cy={y((shown ?? points[last])[name])} r="4.5" />
        ))}
      </svg>
      {shown ? (
        <div className="mo-tip" style={{ left: Math.min(Math.max(x(Math.min(at!, last)), 104), width - 104) }}>
          <b>{shortDay(shown.day)}</b>
          <span><i data-line="without" />{formatMoneyShort(shown.without, currency)} without Mayfly</span>
          <span><i data-line="with" />{formatMoneyShort(shown.spend, currency)} with Mayfly</span>
          <em>{formatMoneyShort(shown.without - shown.spend, currency)} saved</em>
        </div>
      ) : null}
      <table className="md-sr">
        <caption>Cost so far by day</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Without Mayfly</th><th scope="col">With Mayfly</th></tr></thead>
        <tbody>
          {points.map((row) => (
            <tr key={row.day}><th scope="row">{shortDay(row.day)}</th><td>{formatMoneyShort(row.without, currency)}</td><td>{formatMoneyShort(row.spend, currency)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SavingsCard({ savings, now }: { savings: Savings; now: number }) {
  const [range, setRange] = useState<SavingsRange>("days");
  const { points, spend, without, saved, share } = useMemo(() => savingsSeries(savings, range, now), [savings, range, now]);
  return (
    <section className="md-card mo-savings" aria-labelledby="mo-savings">
      <div className="md-head">
        <h2 id="mo-savings">Cost and savings</h2>
        <label className="mo-sort">
          <span className="md-sr">Period</span>
          <select value={range} onChange={(event) => setRange(event.target.value as SavingsRange)}>
            <option value="days">Last 31 days</option>
            <option value="month">This month</option>
          </select>
        </label>
      </div>
      <dl className="mo-money">
        <div><dt>Estimated cost</dt><dd>{formatMoneyShort(spend, savings.currency)}</dd></div>
        <div data-saved="1"><dt>Saved{share > 0 ? ` (${share}%)` : ""}</dt><dd>{formatMoneyShort(saved, savings.currency)}</dd></div>
      </dl>
      {without > 0 && points.length ? (
        <>
          <p className="mo-legend"><span><i data-line="without" />Without Mayfly</span><span><i data-line="with" />With Mayfly</span></p>
          <SavingsChart points={points} currency={savings.currency} />
        </>
      ) : (
        <p className="md-empty">{range === "month" ? "No preview time this month yet." : "No preview time recorded yet. Savings show here once a preview has run and slept."}</p>
      )}
      <a className="md-link" href="/cost">Cost details<AdminIcon name="next" /></a>
    </section>
  );
}

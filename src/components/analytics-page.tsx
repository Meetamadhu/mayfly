"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AdminIcon, adminGet, type AdminIconName } from "@/components/admin-frame";
import { AppShell } from "@/components/app-shell";
import { BarChart, type ChartColumn } from "@/components/charts";
import type { AnalyticsReport, Compared, Range, SiteErrorEntry } from "@/lib/site-stats";

const RANGES: Range[] = [7, 30, 90];
const count = (n: number) => n.toLocaleString("en-IN");
const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
const dayName = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
/** "4.2%" under ten percent, "42%" over it. */
const share = (part: number, whole: number) => {
  const pct = whole > 0 ? Math.min(100, (part / whole) * 100) : 0;
  return `${pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct)}%`;
};

function change({ now, before }: Compared, range: Range) {
  if (before === null) return null;
  if (now === before) return `Same as the ${range} days before`;
  return `${count(Math.abs(now - before))} ${now > before ? "more" : "fewer"} than the ${range} days before`;
}

function Tile({ icon, tone, value, label, note }: { icon: AdminIconName; tone?: "n" | "o"; value: string; label: string; note: string | null }) {
  return (
    <div className="md-card an-tile">
      <span className="md-tile" data-tone={tone}>
        <AdminIcon name={icon} />
      </span>
      <div>
        <h2>{label}</h2>
        <strong>{value}</strong>
        {note ? <p>{note}</p> : null}
      </div>
    </div>
  );
}

function Card({ title, sub, children, aside }: { title: string; sub: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="md-card md-stack">
      <div className="md-head">
        <div>
          <h2>{title}</h2>
          <p className="md-muted">{sub}</p>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** One bar a day, or a week for 90 days: that many single days would be too thin to read or point at. */
function columnsOf(days: AnalyticsReport["days"]): ChartColumn[] {
  const size = days.length > 30 ? 7 : 1;
  const groups: AnalyticsReport["days"][] = [];
  // Full weeks end today, so a shorter one, if any, is the oldest.
  for (let end = days.length; end > 0; end -= size) groups.unshift(days.slice(Math.max(0, end - size), end));
  const every = groups.length > 20 ? 7 : groups.length > 10 ? 3 : 1;
  return groups.map((group, i) => ({
    label: (groups.length - 1 - i) % every === 0 ? dayName(group[0].day) : "",
    title: group.length > 1 ? `${dayName(group[0].day)} to ${dayName(group[group.length - 1].day)}` : dayName(group[0].day),
    values: {
      visits: group.reduce((sum, day) => sum + day.visits, 0),
      views: group.reduce((sum, day) => sum + day.views, 0),
      signups: group.reduce((sum, day) => sum + day.signups, 0),
    },
  }));
}

const MEASURES = [
  { key: "visits", label: "Visits" },
  { key: "views", label: "Page views" },
  { key: "signups", label: "Sign-ups" },
] as const;

function Chart({ data }: { data: AnalyticsReport }) {
  const [measure, setMeasure] = useState<(typeof MEASURES)[number]>(MEASURES[0]);
  return (
    <Card
      title="Day by day"
      sub={data.range === 90 ? "Each bar is a week" : "Each bar is a day"}
      aside={
        <div className="md-switch" role="group" aria-label="What the chart shows">
          {MEASURES.map((item) => (
            <button key={item.key} type="button" aria-pressed={measure.key === item.key} onClick={() => setMeasure(item)}>
              {item.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="an-chart">
        <BarChart columns={columnsOf(data.days)} series={[{ key: measure.key, label: measure.label, tone: "mayfly" }]} format={count} minTop={4} caption={`${measure.label}, last ${data.range} days`} />
      </div>
    </Card>
  );
}

function Funnel({ data }: { data: AnalyticsReport }) {
  const { funnel, range } = data;
  const steps = [
    { label: "Signed up", n: funnel.signups },
    { label: "Connected a repository", n: funnel.connected },
    { label: "Got a preview", n: funnel.previewed },
    { label: "Added credit", n: funnel.paid },
  ];
  return (
    <Card title="From sign-up to paying" sub={`Accounts made in the last ${range} days, and how far they have got`}>
      {funnel.signups ? (
        <ol className="an-bars">
          {steps.map((step) => (
            <li key={step.label}>
              <span>{step.label}</span>
              <b>
                {count(step.n)}
                <small> {share(step.n, funnel.signups)}</small>
              </b>
              <div className="md-bar" aria-hidden="true">
                <i style={{ width: `${(step.n / funnel.signups) * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="md-empty">No new accounts in the last {range} days.</p>
      )}
    </Card>
  );
}

function Sources({ data }: { data: AnalyticsReport }) {
  return (
    <Card title="Where people come from" sub="The site or link that brought them">
      {data.sources.length ? (
        <table className="an-table">
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">Visits</th>
              <th scope="col">Sign-ups</th>
            </tr>
          </thead>
          <tbody>
            {data.sources.map((row) => (
              <tr key={row.source}>
                <th scope="row">{row.source}</th>
                <td>{count(row.visits)}</td>
                <td>{count(row.signups)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="md-empty">No visits counted yet.</p>
      )}
      <p className="an-note">
        {data.unknownSource ? `${plural(data.unknownSource, "sign-up")} with no source: made by you, or before counting began. ` : ""}
        To see which post or email works, add <code>?utm_source=linkedin</code> to the link you share.
      </p>
    </Card>
  );
}

function Pages({ data }: { data: AnalyticsReport }) {
  const most = data.pages[0]?.views ?? 1;
  return (
    <Card title="Most visited pages" sub="Page views on the public website">
      {data.pages.length ? (
        <ol className="an-bars">
          {data.pages.map((row) => (
            <li key={row.page}>
              {row.page === "Other" ? <span>Other pages</span> : <a href={row.page}>{row.page === "/" ? "Home" : row.page}</a>}
              <b>{count(row.views)}</b>
              <div className="md-bar" aria-hidden="true">
                <i style={{ width: `${(row.views / most) * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="md-empty">No page views counted yet.</p>
      )}
    </Card>
  );
}

function ErrorRow({ item }: { item: SiteErrorEntry }) {
  return (
    <li>
      <span className="md-pill" data-tone={item.kind === "server" ? "o" : "n"}>
        {item.kind === "server" ? "Server" : "Browser"}
      </span>
      <div>
        <p>{item.message}</p>
        <small>
          <code>{item.where}</code> Last seen {when(item.lastAt)}
        </small>
      </div>
      <b>{item.count === 1 ? "Once" : `${count(item.count)} times`}</b>
    </li>
  );
}

function Ratings({ data }: { data: AnalyticsReport }) {
  const { rating, range } = data;
  return (
    <Card title="Ratings" sub="From Send feedback, 1 to 5" aside={<a className="md-link" href="/messages#feedback">Read them<AdminIcon name="next" /></a>}>
      {rating.count ? (
        <ol className="an-bars" data-ratings="1">
          {[5, 4, 3, 2, 1].map((n) => (
            <li key={n}>
              <span>{n} {["Poor", "Fair", "Okay", "Good", "Great"][n - 1]}</span>
              <b>{count(rating.spread[n - 1])}</b>
              <div className="md-bar" aria-hidden="true">
                <i style={{ width: `${(rating.spread[n - 1] / rating.count) * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="md-empty">No ratings in the last {range} days.</p>
      )}
    </Card>
  );
}

/** Admin → Analytics: how many people visit, sign up and pay, what breaks for them, and what they think. */
export function AnalyticsPage() {
  const [range, setRange] = useState<Range>(30);
  const [data, setData] = useState<AnalyticsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);

  const load = useCallback(async (wanted: Range) => {
    const ask = ++asked.current;
    setBusy(true);
    try {
      const report = await adminGet<AnalyticsReport>(`/api/admin/analytics?range=${wanted}`);
      // A slower answer to an earlier question must not replace a newer one.
      if (ask !== asked.current) return;
      setData(report);
      setError(null);
    } catch (caught) {
      if (ask === asked.current) setError(caught instanceof Error ? caught.message : "Couldn't load the numbers.");
    } finally {
      if (ask === asked.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(range);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load, range]);

  const shown = data?.range ?? range;
  const rated = data?.rating;
  const newCounting = data ? Date.parse(data.at) - Date.parse(data.since) < data.range * 86_400_000 : false;

  return (
    <AppShell active="analytics">
      <div className="md-dash md-ui an" aria-busy={busy}>
        <h1 className="title-in-header">Analytics</h1>
        <div className="an-head">
          <p className="md-muted">
            {data && newCounting ? `Visits and errors have been counted since ${dayName(data.since)}. ` : ""}
            Your team&apos;s own visits are left out.
          </p>
          <div className="md-tools">
            <div className="md-switch" role="group" aria-label="Days shown">
              {RANGES.map((n) => (
                <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)}>
                  {n} days
                </button>
              ))}
            </div>
            <button type="button" className="md-icon-btn" aria-label="Refresh" title="Refresh" data-spin={busy ? "1" : undefined} disabled={busy} onClick={() => void load(range)}>
              <AdminIcon name="refresh" />
            </button>
          </div>
        </div>

        {error ? (
          <div className="md-card md-problem" role="alert">
            <p>{error}</p>
            <button type="button" className="md-btn" onClick={() => void load(range)}>Try again</button>
          </div>
        ) : null}

        {data && rated ? (
          <>
            <div className="md-grid md-four">
              <Tile icon="globe" value={count(data.visits.now)} label="Visits" note={change(data.visits, shown) ?? plural(data.views.now, "page view")} />
              <Tile
                icon="users"
                value={count(data.signups.now)}
                label="Sign-ups"
                note={data.funnel.visits ? `${share(data.funnel.signupsCounted, data.funnel.visits)} of visits` : change(data.signups, shown)}
              />
              <Tile icon="alert" tone={data.errors.now ? "o" : "n"} value={count(data.errors.now)} label="Website errors" note={change(data.errors, shown) ?? (data.errors.now ? "Listed below" : "None seen")} />
              <Tile icon="quote" value={rated.average === null ? "–" : `${rated.average} / 5`} label="Average rating" note={rated.count ? `From ${plural(rated.count, "rating")}` : "No ratings yet"} />
            </div>

            <div className="md-grid md-split">
              <Chart data={data} />
              <Funnel data={data} />
            </div>

            <div className="md-grid md-two">
              <Sources data={data} />
              <Pages data={data} />
            </div>

            <div className="md-grid md-split">
              <Card title="Website errors" sub="What broke for visitors, newest first. Builds and previews are on their own pages.">
                {data.errorList.length ? (
                  <ul className="an-errors">
                    {data.errorList.map((item) => (
                      <ErrorRow key={`${item.kind} ${item.where} ${item.message}`} item={item} />
                    ))}
                  </ul>
                ) : (
                  <p className="md-empty">Nothing has broken in the last {shown} days.</p>
                )}
              </Card>
              <Ratings data={data} />
            </div>
          </>
        ) : error ? null : (
          <p className="md-muted" role="status">Loading the numbers…</p>
        )}
      </div>
    </AppShell>
  );
}

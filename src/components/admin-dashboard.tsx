"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ADMIN_CHANGED_EVENT, AdminIcon, adminGet, longDate, useAdminNav, type AdminIconName } from "@/components/admin-frame";
import { ActivePreviews, SavingsCard, StateTiles } from "@/components/admin-overview";
import type { AdminDashboard as Data, DashboardMonth, FeedItem, FeedKind, Pair } from "@/lib/admin-dashboard";
import type { Environment } from "@/lib/types";

const count = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 1 });
const rupees = (n: number) => `${n < 0 ? "-" : ""}₹${Math.round(Math.abs(n)).toLocaleString("en-IN")}`;
const hours = (n: number) => `${count(n)} h`;
const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
const percent = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : 0);
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" });
const diff = ({ now, before }: Pair) => Math.round((now - before) * 100) / 100;

function versusYesterday(pair: Pair, show: (n: number) => string) {
  const d = diff(pair);
  return d === 0 ? "Same as yesterday" : `${show(Math.abs(d))} ${d > 0 ? "more" : "fewer"} than yesterday`;
}

function change(pair: Pair, show: (n: number) => string, than: string) {
  const d = diff(pair);
  return { text: d === 0 ? `Same as ${than}` : `${d > 0 ? "+" : "−"}${show(Math.abs(d))} vs ${than}`, up: d > 0 };
}

function ago(iso: string, now: number) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${plural(minutes, "minute")} ago`;
  if (minutes < 1440) return `${plural(Math.floor(minutes / 60), "hour")} ago`;
  return `${plural(Math.floor(minutes / 1440), "day")} ago`;
}

function initials(name: string) {
  const words = name.replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean);
  return ((words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)) || "?").toUpperCase();
}

type Tone = "m" | "n" | "o" | "d";
const Tile = ({ icon, tone = "m" }: { icon: AdminIconName; tone?: Tone }) => (
  <span className="md-tile" data-tone={tone}>
    <AdminIcon name={icon} />
  </span>
);

const FEED: Record<FeedKind, [AdminIconName, Tone]> = {
  wake: ["sun", "m"],
  sleep: ["moon", "n"],
  build: ["branch", "n"],
  ready: ["ok", "m"],
  failed: ["alert", "o"],
  removed: ["x", "n"],
  credit: ["rupee", "d"],
  account: ["user", "n"],
  message: ["mail", "m"],
};

function Feed({ items, now }: { items: FeedItem[]; now: number }) {
  return (
    <ul className="md-feed">
      {items.map((item, i) => (
        <li key={`${item.at}-${i}`}>
          <Tile icon={FEED[item.kind][0]} tone={FEED[item.kind][1]} />
          <div>
            <p>
              <b>{item.who}</b> {item.what}
            </p>
            <time dateTime={item.at}>{ago(item.at, now)}</time>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One side of the business: this month, and today under it. */
function Stat({ href, icon, pill, value, label, what, part, whole, show, today, i }: {
  href: string; icon: AdminIconName; pill: { text: string; up: boolean }; value: string; label: string;
  what: string; part: number; whole: number; show: (n: number) => string; today: { label: string; pair: Pair }; i: number;
}) {
  const pct = percent(part, whole);
  const compared = versusYesterday(today.pair, show);
  return (
    <a className="mo-card mo-stat" href={href} style={{ "--i": i } as CSSProperties}>
      <div className="mo-stat-top">
        <Tile icon={icon} />
        <span className="md-pill" data-tone={pill.up ? "m" : "n"}>{pill.text}</span>
      </div>
      <strong>{value}</strong>
      <h3>{label}</h3>
      <p>
        <span>{what}</span>
        <b>{show(part)} ({pct}%)</b>
      </p>
      <div className="md-bar" role="img" aria-label={`${pct}%`}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <p className="mo-today" title="Days are counted in UTC">
        <span>{today.label} <b>{show(today.pair.now)}</b></span>
        <small data-up={diff(today.pair) > 0 ? "1" : undefined}>{show === count ? compared : compared.replace("fewer", "less")}</small>
      </p>
    </a>
  );
}

function totalsOf(rows: DashboardMonth[]) {
  const sold = rows.reduce((sum, row) => sum + row.sold, 0);
  const used = rows.reduce((sum, row) => sum + row.used, 0);
  return { sold, used, unused: Math.max(0, sold - used), payments: rows.reduce((sum, row) => sum + row.payments, 0) };
}

function exportCsv(data: Data, rows: DashboardMonth[]) {
  const lines: (string | number)[][] = [
    ["Month", "Credit sold (INR)", "Credit used (INR)", "Not used yet (INR)", "Payments"],
    ...rows.map((row) => [row.month, row.sold, row.used, Math.round((row.sold - row.used) * 100) / 100, row.payments]),
    [],
    ["Today (UTC)", "Today", "Yesterday"],
    ["Previews created", data.today.previews.now, data.today.previews.before],
    ["New accounts", data.today.accounts.now, data.today.accounts.before],
    ["Credit sold (INR)", data.today.credit.now, data.today.credit.before],
    ["Awake hours", data.today.awakeHours.now, data.today.awakeHours.before],
    [],
    ["Accounts", data.accounts.total],
    ["Active in last 30 days", data.accounts.active],
    ["Previews this month", data.previews.month.now],
    ["Built without errors", data.previews.built],
    ["Awake hours this month", data.awake.hours],
    ["Billed hours this month", data.awake.billedHours],
    ["Test payments included", data.includeTest ? "yes" : "no"],
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([lines.map((line) => line.join(",")).join("\r\n")], { type: "text/csv" }));
  link.download = `mayfly-dashboard-${data.at.slice(0, 10)}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** /admin: today's numbers, this month, revenue, activity, quick actions and what needs the admin. */
export function AdminDashboard({ onNewPreview, onStarted, previews = null, demoKey = "", previewsError = null, onRefresh }: {
  onNewPreview: () => void;
  onStarted?: number;
  previews?: Environment[] | null;
  demoKey?: string;
  previewsError?: string | null;
  onRefresh?: () => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<3 | 6>(3);
  const [busy, setBusy] = useState<"refresh" | "backup" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const test = useRef<boolean | null>(null);
  const latest = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const setNav = useAdminNav();

  const load = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const body = await adminGet<Data>(`/api/admin/dashboard${test.current === null ? "" : `?test=${test.current ? 1 : 0}`}`);
      if (turn !== latest.current) return false;
      setData(body);
      setNav?.(body);
      setNow(Date.now());
      setError(null);
      return true;
    } catch (caught) {
      if (turn === latest.current) setError(caught instanceof Error ? caught.message : "Couldn't load the dashboard.");
      return false;
    }
  }, [setNav]);

  useEffect(() => {
    void load();
    const update = () => {
      if (!document.hidden) void load();
    };
    const timer = window.setInterval(update, 30_000);
    // A preview changed state, or the admin came back to this tab.
    window.addEventListener(ADMIN_CHANGED_EVENT, update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(ADMIN_CHANGED_EVENT, update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [load, onStarted]);

  const ready = data !== null;
  useEffect(() => {
    if (ready && window.location.hash === "#attention") document.getElementById("attention")?.scrollIntoView();
  }, [ready]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function refresh() {
    setBusy("refresh");
    onRefresh?.();
    if (await load()) setToast("Everything is up to date.");
    setBusy(null);
  }

  async function backUp() {
    setBusy("backup");
    try {
      const response = await fetch("/api/admin/backups", { method: "POST", credentials: "include" });
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "The backup wasn't saved.");
      setToast("Backup saved.");
      await load();
    } catch (caught) {
      setToast(caught instanceof Error ? caught.message : "The backup wasn't saved.");
    } finally {
      setBusy(null);
    }
  }

  const problem = error ? (
    <div className="md-card md-problem" role="alert">
      <p>{error}</p>
      <button type="button" className="md-btn" onClick={() => void refresh()}>Try again</button>
    </div>
  ) : null;

  if (!data) return <div className="md-dash md-ui">{problem ?? <p className="md-muted" role="status">Loading the dashboard…</p>}</div>;

  const month = data.months[data.months.length - 1];
  const last = data.months[data.months.length - 2];
  const than = monthName(last.month);
  const rows = data.months.slice(-range);
  const peak = Math.max(1, ...rows.map((row) => row.sold));
  const totals = totalsOf(rows);
  const waiting = data.low + data.unread + data.chats + data.failed + data.requests;
  const attention: { tone: Tone; icon: AdminIconName; n: number; title: string; text: string; href: string }[] = [
    { tone: "n", icon: "card", n: data.low, title: "Low credit", text: "Accounts close to running out", href: "/admin?tab=people&accounts=low" },
    { tone: "m", icon: "mail", n: data.unread, title: "Unread messages", text: "Contact form and feedback", href: "/messages" },
    ...(data.chats > 0 ? [{ tone: "m" as const, icon: "chat" as const, n: data.chats, title: data.chats === 1 ? "Chat waiting" : "Chats waiting", text: "Live chat", href: "/messages#chat" }] : []),
    { tone: "o", icon: "alert", n: data.failed, title: "Failed builds", text: "Couldn't start, last 7 days", href: "/admin?tab=previews&show=failed" },
    ...(data.requests > 0 ? [{ tone: "m" as const, icon: "key" as const, n: data.requests, title: data.requests === 1 ? "Repository request" : "Repository requests", text: "Waiting for your approval", href: "/admin?tab=people#repositories" }] : []),
  ];

  return (
    <div className="md-dash md-ui">
      {problem}
      <header className="mo-hero">
        <div>
          {/* In browsers this is the page's heading. In the Android app, the app has its own. */}
          {setNav ? <h1>Welcome back, Admin</h1> : <h2>Welcome back, Admin</h2>}
          <p>{longDate(now)}. Here&apos;s how Mayfly is doing today.</p>
        </div>
        <div className="md-tools">
          <button type="button" className="md-icon-btn" aria-label="Refresh" title="Refresh" data-spin={busy === "refresh" ? "1" : undefined} disabled={busy !== null} onClick={() => void refresh()}>
            <AdminIcon name="refresh" />
          </button>
          <button type="button" className="md-btn" onClick={() => exportCsv(data, rows)}>
            <AdminIcon name="download" />
            Export
          </button>
          <button type="button" className="md-btn" data-tone="m" onClick={onNewPreview}>
            <AdminIcon name="plus" />
            Open a preview
          </button>
        </div>
      </header>

      <StateTiles previews={previews} savings={data.savings} now={now} />

      <section className="mo-attention" id="attention" aria-labelledby="mo-attention">
        <h2 id="mo-attention">Needs your attention</h2>
        {waiting ? (
          <ul>
            {attention.map((item) => (
              <li key={item.title}>
                <a data-tone={item.n > 0 ? item.tone : undefined} href={item.href} title={item.text}>
                  <AdminIcon name={item.icon} />
                  <b>{count(item.n)}</b>
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p><AdminIcon name="ok" />All clear. Nothing is waiting for you.</p>
        )}
      </section>

      <div className="md-grid mo-main">
        <div className="md-grid mo-left">
          <ActivePreviews previews={previews} demoKey={demoKey} error={previewsError} now={now} />
          <section className="md-card md-stack">
            <div className="md-head">
              <div>
                <h2>Quick actions</h2>
                <p className="md-muted">Things you do most often</p>
              </div>
            </div>
            <div className="md-actions">
              <button type="button" className="mo-card md-act" data-tone="m" onClick={onNewPreview}>
                <AdminIcon name="plus" /><b>Open a preview</b><span>From any pull request</span>
              </button>
              <a className="mo-card md-act" data-tone="n" href="/admin?tab=money#promo-codes">
                <AdminIcon name="tag" /><b>New promo code</b><span>Free credit or a discount</span>
              </a>
              <a className="mo-card md-act" data-tone="o" href="/policies">
                <AdminIcon name="timer" /><b>Lifetime rules</b><span>When previews sleep or go</span>
              </a>
              <button type="button" className="mo-card md-act" data-tone="t" disabled={busy !== null} onClick={() => void backUp()}>
                <AdminIcon name="db" /><b>{busy === "backup" ? "Backing up…" : "Back up now"}</b>
                <span>{data.lastBackup ? `Last backup ${ago(data.lastBackup, now).toLowerCase()}` : "No backup yet"}</span>
              </button>
            </div>
          </section>
        </div>
        <div className="md-grid">
          <SavingsCard savings={data.savings} now={now} />
          <section className="md-card md-stack md-live">
            <div className="md-head">
              <div>
                <h2>Recent activity</h2>
                <p className="md-muted">Across every account</p>
              </div>
              <span className="md-onair">{error ? "Paused" : "Live"}</span>
            </div>
            {data.feed.length ? <Feed items={data.feed.slice(0, 6)} now={now} /> : <p className="md-empty">Nothing has happened yet.</p>}
            <button type="button" className="md-more" onClick={() => dialog.current?.showModal()}>View all activity</button>
          </section>
        </div>
      </div>

      <section className="md-grid md-four" aria-label="This month">
        <Stat i={0} href="/admin?tab=people" icon="users" pill={{ text: `+${count(data.accounts.added)} this month`, up: data.accounts.added > 0 }} value={count(data.accounts.total)} label="Accounts" what="Active, last 30 days" part={data.accounts.active} whole={data.accounts.total} show={count} today={{ label: "New today", pair: data.today.accounts }} />
        <Stat i={1} href="/admin?tab=previews" icon="branch" pill={change(data.previews.month, count, than)} value={count(data.previews.month.now)} label="Previews this month" what="Built without errors" part={data.previews.built} whole={data.previews.month.now} show={count} today={{ label: "Created today", pair: data.today.previews }} />
        <Stat i={2} href="/cost" icon="timer" pill={change(data.awake.week, hours, "last week")} value={hours(data.awake.hours)} label="Awake time this month" what="Billed hours" part={data.awake.billedHours} whole={data.awake.hours} show={hours} today={{ label: "Awake today", pair: data.today.awakeHours }} />
        <Stat i={3} href="/admin?tab=money#revenue" icon="rupee" pill={change({ now: Math.round(month.sold), before: Math.round(last.sold) }, rupees, than)} value={rupees(month.sold)} label="Credit sold this month" what="Used so far" part={month.used} whole={month.sold} show={rupees} today={{ label: "Sold today", pair: data.today.credit }} />
      </section>

      <div className="md-grid md-split">
        <section className="md-card md-stack">
          <div className="md-head">
            <div>
              <h2>Revenue</h2>
              <p className="md-muted">Prepaid credit sold each month, and how much is used</p>
            </div>
            <div className="md-switch" role="group" aria-label="Months shown">
              {([3, 6] as const).map((n) => (
                <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)}>{n} months</button>
              ))}
            </div>
          </div>
          <div className="md-legend">
            <span><i />Used</span>
            <span><i data-rest="1" />Sold, not used yet</span>
            {data.testPayments > 0 ? (
              <label>
                <input
                  type="checkbox"
                  checked={data.includeTest}
                  onChange={(event) => {
                    test.current = event.target.checked;
                    setData({ ...data, includeTest: event.target.checked });
                    void load();
                  }}
                />
                Include test payments
              </label>
            ) : null}
          </div>
          {totals.payments === 0 ? (
            <p className="md-empty">No payments in the last {range} months.</p>
          ) : (
            <ul className="md-rows" data-n={range}>
              {rows.map((row) => {
                const share = row.sold > 0 ? (row.used / row.sold) * 100 : 0;
                const room = (row.sold / peak) * share;
                const inside = room >= (range === 3 ? 32 : 20);
                return (
                  <li key={row.month}>
                    <div className="md-row-l">
                      <span>
                        <b>{monthName(row.month)}</b>
                        <small>{plural(row.payments, "payment")}{!inside && row.sold > 0 ? ` · ${rupees(row.used)} used` : ""}</small>
                      </span>
                      <span className="md-row-r">
                        {row.growth !== null ? <em data-up={row.growth > 0 ? "1" : undefined}>{row.growth > 0 ? "+" : ""}{count(row.growth)}%</em> : null}
                        <b>{rupees(row.sold)}</b>
                      </span>
                    </div>
                    <div className="md-track" role="img" aria-label={`${monthName(row.month)}: ${rupees(row.sold)} sold, ${rupees(row.used)} used`}>
                      {row.sold > 0 ? (
                        <div className="md-fill" style={{ width: `${(row.sold / peak) * 100}%` }}>
                          <i style={{ width: `${share}%` }}>{inside ? `${rupees(row.used)}${range === 3 ? " used" : ""}` : null}</i>
                        </div>
                      ) : <div className="md-none" />}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <dl className="md-totals">
            {[["Total sold", rupees(totals.sold)], ["Average a month", rupees(totals.sold / range)], ["Credit not used yet", rupees(totals.unused)], ["Payments", count(totals.payments)]].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="md-grid mo-side">
          <section className="md-card md-stack">
            <div className="md-head">
              <div>
                <h2>Top spenders</h2>
                <p className="md-muted">Most credit bought so far</p>
              </div>
              <a className="md-link" href="/admin?tab=money#revenue">View all<AdminIcon name="next" /></a>
            </div>
            {data.spenders.length ? (
              <ol className="md-rank">
                {data.spenders.map((spender, i) => (
                  <li key={spender.id ?? `${spender.name}-${i}`}>
                    <a href={spender.id ? `/admin/accounts/${encodeURIComponent(spender.id)}` : "/admin?tab=money"}>
                      <span className="md-pos">{i + 1}</span>
                      <span className="md-avatar" aria-hidden="true">{initials(spender.name)}</span>
                      <span>
                        <b>{spender.name}</b>
                        <small>{plural(spender.payments, "payment")} · <span className="md-nw">{spender.plan}</span></small>
                      </span>
                      <span className="md-amt">
                        <b>{rupees(spender.paid)}</b>
                        <small><span className={spender.low ? "md-low" : undefined}>{rupees(spender.creditLeft)} left</span></small>
                      </span>
                    </a>
                  </li>
                ))}
              </ol>
            ) : <p className="md-empty">No payments yet.</p>}
          </section>
        </div>
      </div>

      <dialog ref={dialog} className="md-dialog" aria-labelledby="md-all">
        <div className="md-head">
          <h2 id="md-all">All activity</h2>
          <button type="button" className="md-icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}><AdminIcon name="x" /></button>
        </div>
        {data.feed.length ? <Feed items={data.feed} now={now} /> : <p className="md-empty">Nothing has happened yet.</p>}
        <div className="md-tools md-end">
          <a className="md-btn" href="/admin?tab=people#account-activity">Account activity</a>
          <a className="md-btn" data-tone="m" href="/activity">Preview activity</a>
        </div>
      </dialog>
      <div className="md-toast" role="status" hidden={!toast}>{toast}</div>
    </div>
  );
}

"use client";

import {
  COST_RANGES,
  KEPT_DAYS,
  awakeByDay,
  formatDayRange,
  formatHours,
  formatMoneyShort,
  rangeAwake,
  type CostRange,
} from "@/lib/cost-view";
import { SIZE_INFO, PREVIEW_SIZES, hourlyRate, type PreviewSize } from "@/lib/sizes";
import type { Environment, UsageMonth } from "@/lib/types";

/**
 * The top of the Cost page: pick a range, then the totals (awake hours, bill so far, credit used, previews running),
 * awake hours per day, and a breakdown by preview size. With no awake time in the range it shows an empty state.
 */

const icon = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function InfoIcon() {
  return (
    <svg {...icon} width={18} height={18}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

function rate(amount: number, currency: string) {
  return `${currency}${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

function dayKey(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="cs-kpi">
      <span className="cs-kpi-label">{label}</span>
      <strong className="cs-kpi-value">{value}</strong>
      <span className="cs-kpi-note">{note}</span>
    </div>
  );
}

export function CostSummary(props: {
  /** A demo preview is running. It's free for visitors, so it's never in these numbers. */
  demo?: boolean;
  range: CostRange;
  onRange: (range: CostRange) => void;
  custom: { from: string; to: string };
  onCustom: (custom: { from: string; to: string }) => void;
  usage: UsageMonth | undefined;
  environments: Environment[];
  costPerHour: number;
  currency: string;
  running: number | null;
  creditUsed: number | null;
  loaded: boolean;
  now: number;
}) {
  const { range, onRange, custom, onCustom, usage, environments, costPerHour, currency, running, creditUsed, loaded, now, demo } = props;
  const totals = rangeAwake(usage, range, now, custom);
  const today = dayKey(now);
  const shownTo = totals.to > today ? today : totals.to;
  const days = awakeByDay(usage, totals.from, totals.to, now);
  const peak = Math.max(1, ...days.map((d) => d.awakeSeconds));
  const bill = (totals.awakeMoney / 3600) * costPerHour;
  const isOpenMonth = range === "month";
  const earliest = dayKey(now - (KEPT_DAYS - 1) * 86_400_000);
  const fromMs = Date.parse(`${totals.from}T00:00:00Z`);
  const toMs = Date.parse(`${totals.to}T23:59:59Z`);

  // By size: each preview that was up in the range, by its own awake time since it opened.
  const bySize = new Map<PreviewSize, { seconds: number; money: number }>();
  for (const env of environments) {
    if (!env.usage || env.usage.awakeSeconds <= 0) continue;
    const opened = Date.parse(env.createdAt);
    const removed = env.destroyedAt ? Date.parse(env.destroyedAt) : null;
    if (Number.isFinite(opened) && opened > toMs) continue;
    if (removed !== null && Number.isFinite(removed) && removed < fromMs) continue;
    const size = (env.size ?? "standard") as PreviewSize;
    const row = bySize.get(size) ?? { seconds: 0, money: 0 };
    row.seconds += env.usage.awakeSeconds;
    row.money += (env.usage.awakeSeconds / 3600) * hourlyRate(env, costPerHour);
    bySize.set(size, row);
  }
  const sizeRows = PREVIEW_SIZES.map((size) => ({ size, ...(bySize.get(size) ?? { seconds: 0, money: 0 }) }))
    .filter((row) => row.seconds > 0)
    .sort((a, b) => b.money - a.money);
  const sizeTotal = sizeRows.reduce((sum, row) => ({ seconds: sum.seconds + row.seconds, money: sum.money + row.money }), { seconds: 0, money: 0 });
  const sizeTop = Math.max(0.0001, ...sizeRows.map((row) => row.money));

  const empty = loaded && totals.awake <= 0;

  return (
    <div className="cs">
      <div className="cs-toolbar">
        <div className="cs-seg" role="group" aria-label="Range">
          {COST_RANGES.map((item) => (
            <button key={item.id} type="button" aria-pressed={range === item.id} onClick={() => onRange(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <span className="cs-dates">
          <svg {...icon} width={16} height={16}>
            <rect x="3.5" y="5" width="17" height="15" rx="2" />
            <path d="M3.5 10h17M8 3v4M16 3v4" />
          </svg>
          {formatDayRange(totals.from, shownTo)}
        </span>
        {isOpenMonth && !empty ? (
          <span className="cs-pill">
            <InfoIcon />
            Current month: estimate until the month closes
          </span>
        ) : null}
      </div>

      {range === "custom" ? (
        <div className="cs-custom">
          <label>
            <span>From</span>
            <input type="date" min={earliest} max={today} value={custom.from || totals.from} onChange={(e) => onCustom({ ...custom, from: e.target.value })} />
          </label>
          <label>
            <span>To</span>
            <input type="date" min={earliest} max={today} value={custom.to || totals.to} onChange={(e) => onCustom({ ...custom, to: e.target.value })} />
          </label>
          <span className="cs-note">Daily totals are kept for the last {KEPT_DAYS} days.</span>
        </div>
      ) : null}
      {totals.partial ? (
        <p className="cs-note">Daily totals are kept for the last {KEPT_DAYS} days, so days before {formatDayRange(earliest, earliest)} count as 0.</p>
      ) : null}

      {empty ? (
        <>
          <section className="cs-card cs-empty" aria-labelledby="cs-empty-title">
            <span className="cs-empty-icon" aria-hidden="true">
              <svg {...icon} width={26} height={26} strokeWidth={1.9}>
                <ellipse cx="12" cy="6" rx="7" ry="3" />
                <path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6" />
                <path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" />
              </svg>
            </span>
            <h2 id="cs-empty-title">No awake time in this range</h2>
            <p>
              Previews are free while asleep, so a quiet range costs nothing. Costs appear here once a preview is awake.
              {demo ? " The demo preview isn't counted: it's free for visitors." : null}
            </p>
            <div className="cs-empty-actions">
              <a className="cs-btn" href="/board">
                View previews
              </a>
              <a className="cs-link" href="/pricing">
                See pricing
              </a>
            </div>
          </section>
          <aside className="cs-card cs-explain">
            <InfoIcon />
            <div>
              <strong>How cost works</strong>
              <p>You pay for the hours a preview is awake, billed by the second. Asleep previews are free.</p>
            </div>
          </aside>
        </>
      ) : (
        <>
          <section className="cs-card cs-kpis" aria-label="Totals">
            <Kpi label="Awake hours" value={loaded ? formatHours(totals.awake) : "…"} note={isOpenMonth ? "Actual to date" : "Actual"} />
            <Kpi label={isOpenMonth ? "Bill so far" : "Bill"} value={loaded ? formatMoneyShort(bill, currency) : "…"} note="Estimate" />
            <Kpi
              label="Credit used"
              value={creditUsed === null ? "—" : formatMoneyShort(creditUsed, currency)}
              note={creditUsed === null ? "Admins see credit" : "All time, from prepaid credit"}
            />
            <Kpi label="Previews running" value={running === null ? "…" : String(running)} note="Right now" />
          </section>

          <section className="cs-card" aria-labelledby="cs-days-title">
            <h2 id="cs-days-title">Awake hours per day</h2>
            <div
              className="cs-bars"
              role="img"
              aria-label={`Awake hours per day, ${formatDayRange(totals.from, shownTo)}. Total ${formatHours(totals.awake)}.`}
              style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
            >
              {days.map((d) => (
                <span
                  key={d.key}
                  className="cs-bar"
                  data-empty={d.awakeSeconds <= 0 ? "1" : undefined}
                  data-future={d.future ? "1" : undefined}
                  title={`${formatDayRange(d.key, d.key)}: ${d.future ? "not yet" : formatHours(d.awakeSeconds)}`}
                  style={{ height: d.awakeSeconds > 0 ? `${Math.max(4, (d.awakeSeconds / peak) * 100)}%` : undefined }}
                />
              ))}
            </div>
            <p className="cs-note">Bars = hours awake per day (UTC). Empty days are asleep and free.</p>
          </section>

          <section className="cs-card" aria-labelledby="cs-size-title">
            <h2 id="cs-size-title">Breakdown by preview size</h2>
            {sizeRows.length === 0 ? (
              <p className="cs-note">{loaded ? "No preview in this range has tracked awake time yet." : "Loading…"}</p>
            ) : (
              <ul className="cs-sizes">
                {sizeRows.map((row) => (
                  <li key={row.size}>
                    <span className="cs-size-name">
                      {SIZE_INFO[row.size].label} · {formatHours(row.seconds)} × {rate(costPerHour * SIZE_INFO[row.size].weight, currency)}/hr
                    </span>
                    <strong>{formatMoneyShort(row.money, currency)}</strong>
                    <span className="cs-size-bar" aria-hidden="true">
                      <span style={{ width: `${Math.max(2, (row.money / sizeTop) * 100)}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {sizeRows.length ? (
              <p className="cs-note">
                Total {formatHours(sizeTotal.seconds)} · {formatMoneyShort(sizeTotal.money, currency)}. From each preview&apos;s own awake time since it
                opened, for previews that were up in this range, so it can differ from the totals above.
              </p>
            ) : null}
          </section>

          <aside className="cs-card cs-explain">
            <InfoIcon />
            <div>
              <strong>What “awake” means</strong>
              <p>
                A preview is awake while it is running because someone visited it. Time is billed by the second; asleep time is free.
              </p>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { isProblemLine } from "@/lib/build-log";
import { formatBytes } from "@/lib/use-resources";

/**
 * A preview's Logs and Usage, for its own team and the Mayfly admin: the build log and what the app prints, both
 * live as lines arrive, and CPU and memory over the last two hours. Mayfly hides anything that looks like a secret
 * before a line reaches the browser.
 */

type Tab = "build" | "app" | "usage";

const TABS: [Tab, string][] = [
  ["build", "Build log"],
  ["app", "App output"],
  ["usage", "CPU and memory"],
];

export function PreviewObserve({ envId, building }: { envId: string; building: boolean }) {
  const [tab, setTab] = useState<Tab>(building ? "build" : "app");
  return (
    <section aria-labelledby="pd-observe-title" className="pd-observe">
      <h3 className="pd-heading" id="pd-observe-title">
        Logs and usage
      </h3>
      <div className="pv-seg pd-observe-tabs" role="tablist" aria-label="Logs and usage">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            id={`pd-observe-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="pd-observe-panel"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div id="pd-observe-panel" role="tabpanel" aria-labelledby={`pd-observe-tab-${tab}`}>
        {tab === "usage" ? <UsageCharts key={envId} envId={envId} /> : <LiveLog key={`${envId}-${tab}`} envId={envId} source={tab} />}
      </div>
      <p className="pd-hint pd-observe-note">Passwords, keys and tokens are replaced with [hidden] before they're shown.</p>
    </section>
  );
}

// ── Live log ─────────────────────────────────────────────────────────────────────────────────────────────────────

const MAX_LINES = 2000;

type Status = { state: string; message?: string };

const STATE_TEXT: Record<string, string> = {
  running: "Building",
  succeeded: "Build finished",
  failed: "Build failed",
  none: "No build yet",
  awake: "Awake",
  waking: "Waking up",
  asleep: "Asleep",
  unavailable: "Not running",
  ended: "Stopped",
};

function LiveLog({ envId, source }: { envId: string; source: "build" | "app" }) {
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [connected, setConnected] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [copied, setCopied] = useState(false);
  const boxRef = useRef<HTMLPreElement>(null);
  const pausedRef = useRef(false);
  const held = useRef<{ lines: string[]; reset: boolean }>({ lines: [], reset: false });

  useEffect(() => {
    const url = `/api/environments/${encodeURIComponent(envId)}/logs/stream?source=${source}`;
    const stream = new EventSource(url, { withCredentials: true });
    let errors = 0;
    stream.onopen = () => {
      errors = 0;
      setConnected(true);
      setFailed(false);
    };
    stream.onerror = () => {
      setConnected(false);
      errors += 1;
      // The browser keeps retrying on its own; after a few misses (signed out, not found) say so and stop.
      if (errors >= 4 || stream.readyState === EventSource.CLOSED) {
        stream.close();
        setFailed(true);
      }
    };
    stream.addEventListener("lines", (event) => {
      let body: { lines?: unknown; reset?: unknown };
      try {
        body = JSON.parse((event as MessageEvent<string>).data);
      } catch {
        return;
      }
      const incoming = Array.isArray(body.lines) ? body.lines.filter((line): line is string => typeof line === "string") : [];
      const reset = body.reset === true;
      if (pausedRef.current) {
        held.current = reset ? { lines: incoming, reset: true } : { lines: [...held.current.lines, ...incoming].slice(-MAX_LINES), reset: held.current.reset };
        return;
      }
      setLines((before) => (reset ? incoming : [...before, ...incoming]).slice(-MAX_LINES));
    });
    stream.addEventListener("status", (event) => {
      try {
        const body = JSON.parse((event as MessageEvent<string>).data) as Status;
        if (typeof body.state === "string") setStatus(body);
        if (body.state === "ended") {
          stream.close();
          setConnected(false);
        }
      } catch {
        // Ignore a status that isn't JSON.
      }
    });
    return () => stream.close();
  }, [envId, source]);

  useEffect(() => {
    const box = boxRef.current;
    if (box && follow) box.scrollTop = box.scrollHeight;
  }, [lines, follow]);

  function togglePause() {
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
    if (!next) {
      const { lines: waiting, reset } = held.current;
      held.current = { lines: [], reset: false };
      if (reset || waiting.length > 0) setLines((before) => (reset ? waiting : [...before, ...waiting]).slice(-MAX_LINES));
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const live = connected && !paused;
  const stateText = status ? (STATE_TEXT[status.state] ?? status.state) : connected ? "Connected" : "Connecting…";
  const empty =
    source === "build"
      ? status?.message ?? "Nothing built yet."
      : status?.state === "unavailable"
        ? status.message ?? "This preview isn't running."
        : "The app hasn't printed anything since it last started.";

  return (
    <div className="build-log live-log">
      <div className="build-log-head">
        <span className="live-log-state">
          <span className="live-dot" data-live={live ? "1" : undefined} aria-hidden="true" />
          <span>
            {paused ? "Paused" : live ? "Live" : failed ? "Disconnected" : "Connecting…"} · {stateText}
          </span>
        </span>
        <span className="build-log-actions">
          <button type="button" className="build-log-copy" aria-pressed={paused} onClick={togglePause} disabled={failed}>
            {paused ? "Resume" : "Pause"}
          </button>
          {lines.length > 0 ? (
            <button type="button" className="build-log-copy" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy"}
            </button>
          ) : null}
        </span>
      </div>
      <pre
        className="build-log-box live-log-box"
        ref={boxRef}
        tabIndex={0}
        aria-label={source === "build" ? "Build log" : "App output"}
        aria-live="off"
        onScroll={(event) => {
          const box = event.currentTarget;
          setFollow(box.scrollHeight - box.scrollTop - box.clientHeight < 24);
        }}
      >
        {lines.length === 0
          ? failed
            ? "Couldn't open the live log. Close this panel and open it again, or sign in again."
            : empty
          : lines.map((line, index) => (
              <span key={index} className={isProblemLine(line) ? "build-log-problem" : line.startsWith("» ") ? "live-log-step" : undefined}>
                {line}
                {"\n"}
              </span>
            ))}
      </pre>
      {!follow && lines.length > 0 ? (
        <button
          type="button"
          className="build-log-copy live-log-jump"
          onClick={() => {
            setFollow(true);
            const box = boxRef.current;
            if (box) box.scrollTop = box.scrollHeight;
          }}
        >
          Jump to newest
        </button>
      ) : null}
    </div>
  );
}

// ── CPU and memory charts ────────────────────────────────────────────────────────────────────────────────────────

type Sample = { t: number; cpuPercent: number; memUsedBytes: number; memLimitBytes: number | null };

function UsageCharts({ envId }: { envId: string }) {
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    async function load() {
      if (document.visibilityState !== "hidden") {
        try {
          const response = await fetch(`/api/environments/${encodeURIComponent(envId)}/usage`, { credentials: "include", cache: "no-store" });
          const body = (await response.json().catch(() => ({}))) as { ok?: boolean; samples?: Sample[]; error?: string };
          if (!stopped) {
            if (response.ok && body.ok && Array.isArray(body.samples)) {
              setSamples(body.samples);
              setError(null);
            } else setError(body.error ?? "Couldn't read this preview's usage.");
          }
        } catch {
          if (!stopped) setError("Couldn't read this preview's usage.");
        }
      }
      if (!stopped) timer = setTimeout(() => void load(), 30_000);
    }
    void load();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [envId]);

  if (error && !samples) return <p className="pd-hint" role="alert">{error}</p>;
  if (!samples) return <p className="pd-hint">Reading…</p>;
  if (samples.length === 0) {
    return (
      <p className="pd-hint usage-empty">
        No readings yet. Mayfly reads CPU and memory every 30 seconds while the preview is awake and keeps the last two hours.
      </p>
    );
  }
  const limit = [...samples].reverse().find((s) => s.memLimitBytes !== null)?.memLimitBytes ?? null;
  return (
    <div className="usage-charts">
      <LineChart
        title="CPU"
        samples={samples}
        value={(s) => s.cpuPercent}
        max={100}
        format={(v) => `${Math.round(v)}%`}
        axis={["0%", "50%", "100%"]}
        note={limit !== null ? "Share of the preview's CPU allowance." : "Share of one CPU."}
      />
      <LineChart
        title="Memory"
        samples={samples}
        value={(s) => s.memUsedBytes}
        max={limit ?? Math.max(...samples.map((s) => s.memUsedBytes)) * 1.25}
        format={(v) => formatBytes(v)}
        axis={["0", formatBytes((limit ?? Math.max(...samples.map((s) => s.memUsedBytes)) * 1.25) / 2), formatBytes(limit ?? Math.max(...samples.map((s) => s.memUsedBytes)) * 1.25)]}
        note={limit !== null ? `The top of the chart is the preview's ${formatBytes(limit)} limit. Near it, the app may be stopped and restarted.` : "Plain-process previews have no memory limit."}
      />
      <details className="usage-table">
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">CPU</th>
              <th scope="col">Memory</th>
            </tr>
          </thead>
          <tbody>
            {[...samples].reverse().map((s) => (
              <tr key={s.t}>
                <td>{clock(s.t)}</td>
                <td>{Math.round(s.cpuPercent)}%</td>
                <td>{formatBytes(s.memUsedBytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function clock(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const W = 560;
const H = 150;
const PAD = { left: 48, right: 10, top: 10, bottom: 22 };
/** Readings further apart than this are drawn as a gap (the preview was asleep). */
const GAP_MS = 95_000;

function LineChart(props: {
  title: string;
  samples: Sample[];
  value: (s: Sample) => number;
  max: number;
  format: (v: number) => string;
  axis: [string, string, string];
  note: string;
}) {
  const { samples, value, format } = props;
  const [hover, setHover] = useState<number | null>(null);
  const max = props.max > 0 ? props.max : 1;
  const end = samples[samples.length - 1].t;
  const start = Math.min(samples[0].t, end - 10 * 60_000);
  const span = Math.max(1, end - start);
  const x = (t: number) => PAD.left + ((t - start) / span) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - Math.min(1, Math.max(0, v / max))) * (H - PAD.top - PAD.bottom);

  const path = useMemo(() => {
    let d = "";
    samples.forEach((s, i) => {
      const gap = i === 0 || s.t - samples[i - 1].t > GAP_MS;
      d += `${gap ? "M" : "L"}${x(s.t).toFixed(1)},${y(value(s)).toFixed(1)}`;
    });
    return d;
    // x and y follow from samples and max.
  }, [samples, max]);

  const latest = samples[samples.length - 1];
  const shown = hover !== null ? samples[hover] : null;

  function pick(clientX: number, svg: SVGSVGElement) {
    const box = svg.getBoundingClientRect();
    const at = ((clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < samples.length; i++) if (Math.abs(x(samples[i].t) - at) < Math.abs(x(samples[best].t) - at)) best = i;
    setHover(best);
  }

  return (
    <figure className="usage-chart">
      <figcaption>
        <strong>{props.title}</strong>
        <span>
          {shown ? `${format(value(shown))} at ${clock(shown.t)}` : `Now ${format(value(latest))}`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${props.title} over the last ${Math.round(span / 60_000)} minutes, now ${format(value(latest))}`}
        onPointerMove={(event) => pick(event.clientX, event.currentTarget)}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((f, i) => (
          <g key={f}>
            <line className="usage-grid" x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} />
            <text className="usage-axis" x={PAD.left - 6} y={y(max * f) + 4} textAnchor="end">
              {props.axis[i]}
            </text>
          </g>
        ))}
        <text className="usage-axis" x={PAD.left} y={H - 4}>
          {clock(start)}
        </text>
        <text className="usage-axis" x={W - PAD.right} y={H - 4} textAnchor="end">
          {clock(end)}
        </text>
        <path className="usage-line" d={path} />
        {shown ? (
          <g>
            <line className="usage-cross" x1={x(shown.t)} x2={x(shown.t)} y1={PAD.top} y2={H - PAD.bottom} />
            <circle className="usage-dot" cx={x(shown.t)} cy={y(value(shown))} r={4} />
          </g>
        ) : (
          <circle className="usage-dot" cx={x(latest.t)} cy={y(value(latest))} r={4} />
        )}
      </svg>
      <p className="pd-hint">{props.note}</p>
    </figure>
  );
}

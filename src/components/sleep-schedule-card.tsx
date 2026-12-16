"use client";

import { useEffect, useState } from "react";

type Schedule = { timezone: string; nights: { from: string; to: string } | null; daysOff: number[]; label: string; quietHours: number };
type View = {
  ok: boolean;
  schedule: Schedule | null;
  asleep: boolean;
  asleepUntil: string | null;
  asleepUntilLabel: string | null;
  wokenUntil: string | null;
  wakeHours: number[];
  error?: string;
};

const DAYS = [
  { id: 1, name: "Mon" },
  { id: 2, name: "Tue" },
  { id: 3, name: "Wed" },
  { id: 4, name: "Thu" },
  { id: 5, name: "Fri" },
  { id: 6, name: "Sat" },
  { id: 0, name: "Sun" },
];

function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function zones(current: string) {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    list = [];
  }
  return [...new Set([current, "UTC", ...list])].filter(Boolean);
}

function time(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/**
 * The client's sleep schedule (Billing page): quiet hours at night and on days off when previews stay asleep and use
 * no credit, in the client's own time zone, plus "Wake early" for the odd late review.
 */
export function SleepScheduleCard() {
  const [view, setView] = useState<View | null>(null);
  const [on, setOn] = useState(false);
  const [nightsOn, setNightsOn] = useState(true);
  const [from, setFrom] = useState("20:00");
  const [to, setTo] = useState("08:00");
  const [daysOff, setDaysOff] = useState<number[]>([0, 6]);
  const [timezone, setTimezone] = useState("UTC");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function load(body: View) {
    setView(body);
    const schedule = body.schedule;
    setOn(Boolean(schedule));
    if (schedule) {
      setNightsOn(Boolean(schedule.nights));
      if (schedule.nights) {
        setFrom(schedule.nights.from);
        setTo(schedule.nights.to);
      }
      setDaysOff(schedule.daysOff);
      setTimezone(schedule.timezone);
    }
  }

  useEffect(() => {
    setTimezone(browserZone());
    void (async () => {
      const res = await fetch("/api/sleep-schedule", { credentials: "include", cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      load((await res.json()) as View);
    })();
  }, []);

  async function send(action: "save" | "off" | "wake" | "sleep", hours?: number) {
    setBusy(action === "wake" ? `wake:${hours}` : action);
    setMessage(null);
    try {
      const res =
        action === "save" || action === "off"
          ? await fetch("/api/sleep-schedule", {
              method: "PUT",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(action === "off" ? { off: true } : { timezone, nights: nightsOn ? { from, to } : null, daysOff }),
            })
          : await fetch("/api/sleep-schedule/wake", {
              method: action === "wake" ? "POST" : "DELETE",
              credentials: "include",
              headers: action === "wake" ? { "content-type": "application/json" } : undefined,
              body: action === "wake" ? JSON.stringify({ hours }) : undefined,
            });
      const body = (await res.json().catch(() => ({}))) as Partial<View> & { error?: string };
      if (!res.ok || body.ok === false) {
        setMessage({ ok: false, text: body.error ?? "That didn't work. Try again." });
        return;
      }
      load(body as View);
      setMessage({
        ok: true,
        text:
          action === "off"
            ? "Sleep schedule is off. Previews wake whenever someone visits."
            : action === "save"
              ? "Saved. Previews sleep in these hours and don't use credit."
              : action === "wake"
                ? `Previews can wake for the next ${hours} hour${hours === 1 ? "" : "s"}. Open one to wake it.`
                : "Back on schedule: previews are asleep again.",
      });
    } catch {
      setMessage({ ok: false, text: "Couldn't reach Mayfly. Try again." });
    } finally {
      setBusy(null);
    }
  }

  if (!view) return null;
  const options = zones(timezone);

  return (
    <section className="board-rail-card bl-card ss-card" id="sleep-schedule" aria-labelledby="ss-title">
      <div className="bl-head">
        <h2 id="ss-title">Sleep schedule</h2>
        <span className="ca-status" data-on={view.schedule ? "1" : undefined}>
          {view.schedule ? (view.asleep ? "Asleep now" : "On") : "Off"}
        </span>
      </div>
      <p>
        Keep previews asleep at night and on days off, so they use no credit while nobody is reviewing. In quiet hours a
        visit shows an &ldquo;asleep&rdquo; page instead of waking the preview. New previews still build, then sleep until
        the morning.
      </p>
      {view.schedule ? (
        <p className="help">
          {view.schedule.label}. That&apos;s about {view.schedule.quietHours} hours a week asleep.
        </p>
      ) : null}

      {view.asleep ? (
        <div className="ss-now" role="status">
          <p>
            Previews are asleep now{view.asleepUntilLabel ? ` until ${view.asleepUntilLabel}` : ""}. Need one tonight?
          </p>
          <div className="ca-actions">
            {view.wakeHours.map((hours) => (
              <button key={hours} type="button" className="np-secondary" disabled={busy !== null} onClick={() => void send("wake", hours)}>
                {busy === `wake:${hours}` ? "Waking…" : `Wake for ${hours} h`}
              </button>
            ))}
          </div>
        </div>
      ) : view.wokenUntil ? (
        <div className="ss-now" role="status">
          <p>Woken early: previews can wake until {time(view.wokenUntil)}.</p>
          <div className="ca-actions">
            <button type="button" className="np-secondary" disabled={busy !== null} onClick={() => void send("sleep")}>
              {busy === "sleep" ? "Saving…" : "Back to sleep now"}
            </button>
          </div>
        </div>
      ) : null}

      <label className="ss-toggle">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
        <span>Use a sleep schedule</span>
      </label>

      {on ? (
        <form
          className="ss-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send("save");
          }}
        >
          <fieldset className="ss-group">
            <legend>Nights</legend>
            <label className="ss-toggle">
              <input type="checkbox" checked={nightsOn} onChange={(e) => setNightsOn(e.target.checked)} />
              <span>Asleep every night</span>
            </label>
            {nightsOn ? (
              <div className="ss-times">
                <label>
                  <span>From</span>
                  <input type="time" required value={from} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label>
                  <span>To</span>
                  <input type="time" required value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
              </div>
            ) : null}
          </fieldset>
          <fieldset className="ss-group">
            <legend>Days off (asleep all day)</legend>
            <div className="ss-days">
              {DAYS.map((day) => (
                <label key={day.id} className="ss-day">
                  <input
                    type="checkbox"
                    checked={daysOff.includes(day.id)}
                    onChange={(e) =>
                      setDaysOff((old) => (e.target.checked ? [...old, day.id] : old.filter((item) => item !== day.id)).sort((a, b) => a - b))
                    }
                  />
                  <span>{day.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="ss-zone">
            <span>Time zone</span>
            <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {options.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </label>
          <div className="ca-actions">
            <button type="submit" className="np-primary" disabled={busy !== null}>
              {busy === "save" ? "Saving…" : "Save schedule"}
            </button>
          </div>
        </form>
      ) : view.schedule ? (
        <div className="ca-actions">
          <button type="button" className="np-secondary" disabled={busy !== null} onClick={() => void send("off")}>
            {busy === "off" ? "Saving…" : "Turn the schedule off"}
          </button>
        </div>
      ) : null}

      {message ? (
        <p className={message.ok ? "notice" : "error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}

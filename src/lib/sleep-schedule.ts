import { ledgerFor, ledgerOf } from "./ledger";
import { repoKey } from "./ownership";
import type { State } from "./store";

/**
 * A client's sleep schedule: quiet hours when the account's previews stay asleep, so they don't use credit at night
 * or at weekends. The account owner (or a team admin) sets it on Billing, in their own time zone.
 *
 *  - Nights: every day from `nights.from` to `nights.to`, e.g. 20:00 to 08:00 (it may cross midnight).
 *  - Days off: whole days asleep, e.g. Saturday and Sunday.
 *  - Wake early: a person can wake the account's previews for 1 to 4 hours during quiet hours (`wakeUntil`).
 *
 * While quiet hours apply, Mayfly puts the account's previews to sleep, a visit shows an "asleep on schedule" page
 * instead of waking them, and keep-awake, awake hours and pre-wakes don't wake them. New previews still build, then
 * sleep until the morning. Like the spending limit, this file only works out what should be true; lifecycle.ts and
 * the preview proxy make it so.
 */

export interface SleepSchedule {
  /** An IANA time zone such as "Asia/Kolkata". */
  timezone: string;
  /** Asleep every night between these 24-hour "HH:MM" times; null for no nightly sleep. */
  nights: { from: string; to: string } | null;
  /** Whole days asleep, 0 is Sunday. */
  daysOff: number[];
  /** A person woke the previews early, until this time (ISO). */
  wakeUntil?: string | null;
  updatedAt?: string;
}

export const WAKE_EARLY_HOURS = [1, 2, 4] as const;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function minutesOf(time: string) {
  const match = TIME_PATTERN.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timezone: string) {
  let found = formatters.get(timezone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    if (formatters.size > 200) formatters.clear();
    formatters.set(timezone, found);
  }
  return found;
}

export function isValidTimezone(zone: unknown): zone is string {
  if (typeof zone !== "string" || !zone || zone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The weekday (0 = Sunday) and minutes since midnight at this moment, in a time zone. */
function localParts(ms: number, timezone: string) {
  const parts = formatter(timezone).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { day: WEEKDAYS[get("weekday")] ?? 0, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** Quiet at this local weekday and minute? Ignores a wake-early. */
export function quietAt(schedule: Pick<SleepSchedule, "nights" | "daysOff">, day: number, minutes: number) {
  if (schedule.daysOff.includes(day)) return true;
  if (!schedule.nights) return false;
  const from = minutesOf(schedule.nights.from);
  const to = minutesOf(schedule.nights.to);
  if (from === null || to === null || from === to) return false;
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

/** How many hours a week the schedule keeps previews asleep (for the "saves about" line). */
export function quietHoursPerWeek(schedule: Pick<SleepSchedule, "nights" | "daysOff">) {
  let quiet = 0;
  for (let day = 0; day < 7; day += 1) for (let minute = 0; minute < 1440; minute += 15) if (quietAt(schedule, day, minute)) quiet += 15;
  return Math.round((quiet / 60) * 10) / 10;
}

export type SleepNow = { asleep: false } | { asleep: true; until: number | null };

/**
 * Is the schedule holding previews asleep at `now`, and until when (the next minute it allows them awake; null if it
 * never does within 8 days, which parseSleepSchedule refuses anyway)?
 */
export function sleepNow(schedule: SleepSchedule | undefined, now = Date.now()): SleepNow {
  if (!schedule || !isValidTimezone(schedule.timezone)) return { asleep: false };
  const woken = schedule.wakeUntil ? Date.parse(schedule.wakeUntil) : NaN;
  if (Number.isFinite(woken) && woken > now) return { asleep: false };
  const local = localParts(now, schedule.timezone);
  if (!quietAt(schedule, local.day, local.minutes)) return { asleep: false };
  // Step a minute at a time (from the start of this minute) until the schedule allows waking. Time zones shift by
  // whole minutes, so this lands on the real boundary even across a clock change.
  const start = now - (now % 60_000);
  for (let step = 1; step <= 8 * 24 * 60; step += 1) {
    const at = start + step * 60_000;
    const next = localParts(at, schedule.timezone);
    if (!quietAt(schedule, next.day, next.minutes)) return { asleep: true, until: at };
  }
  return { asleep: true, until: null };
}

/** "Mon 08:00" in the schedule's own time zone. */
export function localLabel(ms: number, timezone: string) {
  const local = localParts(ms, timezone);
  const hh = String(Math.floor(local.minutes / 60)).padStart(2, "0");
  const mm = String(local.minutes % 60).padStart(2, "0");
  return `${DAY_NAMES[local.day]} ${hh}:${mm}`;
}

/** "Asleep 20:00 to 08:00 every night, and all day Sat, Sun (Asia/Kolkata)" */
export function describeSleep(schedule: Pick<SleepSchedule, "nights" | "daysOff" | "timezone">) {
  const parts: string[] = [];
  if (schedule.nights) parts.push(`${schedule.nights.from} to ${schedule.nights.to} every night`);
  if (schedule.daysOff.length) parts.push(`all day ${schedule.daysOff.map((day) => DAY_NAMES[day]).join(", ")}`);
  return `Asleep ${parts.join(", and ")} (${schedule.timezone})`;
}

export type SleepParse = { ok: true; schedule: SleepSchedule | null } | { ok: false; error: string };

/**
 * Check a schedule sent from Billing: { timezone, nights: { from, to } | null, daysOff: number[] }, or
 * { off: true } to turn it off. Nothing is clamped; anything unexpected is refused.
 */
export function parseSleepSchedule(input: unknown, now = new Date().toISOString()): SleepParse {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Send the sleep schedule as JSON." };
  const body = input as Record<string, unknown>;
  if (body.off === true) return { ok: true, schedule: null };
  const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "";
  if (!isValidTimezone(timezone)) return { ok: false, error: `“${String(timezone).slice(0, 40)}” isn't a time zone (try Asia/Kolkata or UTC).` };
  let nights: SleepSchedule["nights"] = null;
  if (body.nights !== null && body.nights !== undefined) {
    if (typeof body.nights !== "object" || Array.isArray(body.nights)) return { ok: false, error: "Nights need a from and a to time." };
    const raw = body.nights as Record<string, unknown>;
    const from = typeof raw.from === "string" ? raw.from.trim() : "";
    const to = typeof raw.to === "string" ? raw.to.trim() : "";
    if (minutesOf(from) === null || minutesOf(to) === null) return { ok: false, error: "Times look like 20:00 and 08:00." };
    if (from === to) return { ok: false, error: "The night must start and end at different times." };
    nights = { from, to };
  }
  if (body.daysOff !== undefined && !Array.isArray(body.daysOff)) return { ok: false, error: "Days off must be a list." };
  const list = (body.daysOff as unknown[] | undefined) ?? [];
  if (list.length > 7 || list.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 6)) {
    return { ok: false, error: "Days off are 0 (Sunday) to 6 (Saturday)." };
  }
  const daysOff = [...new Set(list as number[])].sort((a, b) => a - b);
  if (!nights && daysOff.length === 0) return { ok: false, error: "Choose night hours, days off, or both." };
  if (daysOff.length === 7) return { ok: false, error: "Leave at least one day awake, or turn the schedule off." };
  const schedule: SleepSchedule = { timezone, nights, daysOff, wakeUntil: null, updatedAt: now };
  if (quietHoursPerWeek(schedule) > 7 * 24 - 1) return { ok: false, error: "Leave at least an hour a week awake." };
  return { ok: true, schedule };
}

/** A saved schedule read back from the state file, or undefined when it isn't a valid one. */
export function asSleepSchedule(value: unknown): SleepSchedule | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const parsed = parseSleepSchedule(raw, typeof raw.updatedAt === "string" ? raw.updatedAt : undefined);
  if (!parsed.ok || !parsed.schedule) return undefined;
  const wake = typeof raw.wakeUntil === "string" && Number.isFinite(Date.parse(raw.wakeUntil)) ? raw.wakeUntil : null;
  return { ...parsed.schedule, wakeUntil: wake };
}

export type AsleepStatus = { until: number | null; timezone: string };

export function sleepMessage(status: AsleepStatus) {
  const when = status.until === null ? "later" : `at ${localLabel(status.until, status.timezone)} (${status.timezone})`;
  return `This account's previews sleep on a schedule to save credit. They can wake ${when}. The account owner or a team admin can wake them early on Billing.`;
}

// Repositories whose account is in its quiet hours, kept in memory for the preview proxy (set on every reaper tick
// and whenever a schedule changes), like the spending limit.
const holder = globalThis as unknown as { __mayflyAsleep?: Map<string, AsleepStatus> };

export function refreshSleepingRepos(state: State, now = Date.now()) {
  const asleep = new Map<string, AsleepStatus>();
  const checked = new Map<string, AsleepStatus | null>();
  for (const [repository, owner] of Object.entries(state.repoOwners ?? {})) {
    const id = ledgerFor(state, repository);
    if (!id || owner !== id) continue;
    if (!checked.has(id)) {
      const schedule = ledgerOf(state, id).sleep;
      const status = sleepNow(schedule, now);
      checked.set(id, status.asleep && schedule ? { until: status.until, timezone: schedule.timezone } : null);
    }
    const status = checked.get(id);
    if (status) asleep.set(repoKey(repository), status);
  }
  holder.__mayflyAsleep = asleep;
  return asleep;
}

/** The quiet-hours status when this repository's account is asleep on its schedule right now, else null. */
export function repoAsleepOnSchedule(repository: string, now = Date.now()): AsleepStatus | null {
  const status = holder.__mayflyAsleep?.get(repoKey(repository));
  if (!status) return null;
  // Quiet hours ended since the last tick: let the visit through rather than wait up to a minute.
  if (status.until !== null && status.until <= now) return null;
  return status;
}

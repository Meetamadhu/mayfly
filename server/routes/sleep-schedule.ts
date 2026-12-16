import express, { Router } from "express";
import { logAccount } from "@/lib/account-log";
import { ledgerOf, setLedger } from "@/lib/ledger";
import {
  describeSleep,
  localLabel,
  parseSleepSchedule,
  quietHoursPerWeek,
  refreshSleepingRepos,
  sleepNow,
  WAKE_EARLY_HOURS,
  type SleepSchedule,
} from "@/lib/sleep-schedule";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { ledgerForRequest } from "../lib/account";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * A client's sleep schedule (quiet hours when their previews stay asleep to save credit). The account owner and
 * team admins reach these; members get 403 like other billing settings. Changes must come from this site (Origin
 * check in ledgerForRequest), and an admin viewing as a client is read-only (view-as middleware).
 *   GET    /api/sleep-schedule              the schedule, whether previews are asleep now and until when
 *   PUT    /api/sleep-schedule              { timezone, nights: { from, to } | null, daysOff: number[] } or { off: true }
 *   POST   /api/sleep-schedule/wake         { hours: 1 | 2 | 4 } wake the previews early, during quiet hours only
 *   DELETE /api/sleep-schedule/wake         end a wake-early, so quiet hours apply again
 * The admin without a user session gets 400: the server's own previews use awake hours in Admin instead.
 */
export const sleepScheduleRouter = Router();

const json = express.json({ limit: "2kb" });
const withJson: express.RequestHandler = (req, res, next) =>
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send JSON." }, 400);
      return;
    }
    next();
  });

async function who(req: express.Request, res: express.Response): Promise<{ id: string; userId: string | null } | undefined> {
  const found = await ledgerForRequest(req, res, { teamAdmins: true });
  if (!found) return undefined;
  if (found.id === null) {
    sendJson(res, { ok: false, code: "invalid", error: "Sleep schedules are for client accounts. The server's own previews use awake hours in Admin." }, 400);
    return undefined;
  }
  return { id: found.id, userId: found.userId ?? null };
}

function view(state: State, id: string, now = Date.now()) {
  const schedule = ledgerOf(state, id).sleep ?? null;
  const status = sleepNow(schedule ?? undefined, now);
  const woken = schedule?.wakeUntil ? Date.parse(schedule.wakeUntil) : NaN;
  const wokenUntil = Number.isFinite(woken) && woken > now ? new Date(woken).toISOString() : null;
  return {
    ok: true,
    schedule: schedule
      ? { timezone: schedule.timezone, nights: schedule.nights, daysOff: schedule.daysOff, label: describeSleep(schedule), quietHours: quietHoursPerWeek(schedule) }
      : null,
    asleep: status.asleep,
    asleepUntil: status.asleep && status.until !== null ? new Date(status.until).toISOString() : null,
    asleepUntilLabel: status.asleep && status.until !== null && schedule ? localLabel(status.until, schedule.timezone) : null,
    wokenUntil,
    wakeHours: WAKE_EARLY_HOURS,
  };
}

function same(a: SleepSchedule | undefined, b: SleepSchedule | null) {
  if (!a || !b) return !a && !b;
  return a.timezone === b.timezone && JSON.stringify(a.nights) === JSON.stringify(b.nights) && a.daysOff.join() === b.daysOff.join();
}

sleepScheduleRouter.get(
  "/api/sleep-schedule",
  asyncHandler(async (req, res) => {
    const found = await who(req, res);
    if (!found) return;
    res.setHeader("cache-control", "no-store");
    sendJson(res, view(await loadState(), found.id));
  }),
);

sleepScheduleRouter.put(
  "/api/sleep-schedule",
  withJson,
  asyncHandler(async (req, res) => {
    const found = await who(req, res);
    if (!found) return;
    const parsed = parseSleepSchedule(req.body);
    if (!parsed.ok) {
      sendJson(res, { ok: false, code: "invalid", error: parsed.error }, 400);
      return;
    }
    const state = await exclusive(async () => {
      const current = await loadState();
      const before = ledgerOf(current, found.id).sleep;
      // A wake-early carries over an edit of the times, so saving doesn't put previews someone woke back to sleep.
      const next = parsed.schedule ? { ...parsed.schedule, wakeUntil: before?.wakeUntil ?? null } : undefined;
      setLedger(current, found.id, { sleep: next });
      if (!same(before, parsed.schedule)) {
        logAccount(current, {
          accountId: found.id,
          actorId: found.userId,
          kind: "sleep_changed",
          detail: parsed.schedule ? `Sleep schedule set: ${describeSleep(parsed.schedule)}` : "Sleep schedule turned off",
        });
      }
      await saveState(current);
      refreshSleepingRepos(current);
      return current;
    });
    sendJson(res, view(state, found.id));
  }),
);

sleepScheduleRouter.post(
  "/api/sleep-schedule/wake",
  withJson,
  asyncHandler(async (req, res) => {
    const found = await who(req, res);
    if (!found) return;
    const hours = (req.body as { hours?: unknown } | undefined)?.hours;
    if (typeof hours !== "number" || !(WAKE_EARLY_HOURS as readonly number[]).includes(hours)) {
      sendJson(res, { ok: false, code: "invalid", error: `Wake them for ${WAKE_EARLY_HOURS.join(", ")} hours.` }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const current = await loadState();
      const schedule = ledgerOf(current, found.id).sleep;
      if (!schedule) return { error: "There's no sleep schedule, so your previews already wake when visited." };
      const now = Date.now();
      if (!sleepNow(schedule, now).asleep) return { error: "Your previews aren't in their quiet hours right now." };
      const until = new Date(now + hours * 3_600_000).toISOString();
      setLedger(current, found.id, { sleep: { ...schedule, wakeUntil: until } });
      logAccount(current, { accountId: found.id, actorId: found.userId, kind: "sleep_changed", detail: `Previews woken early for ${hours} hour${hours === 1 ? "" : "s"}` });
      await saveState(current);
      refreshSleepingRepos(current, now);
      return { state: current };
    });
    if ("error" in result) {
      sendJson(res, { ok: false, code: "conflict", error: result.error }, 409);
      return;
    }
    // Nothing to tell the gates: they idle as usual, and the next visit wakes a preview.
    sendJson(res, view(result.state, found.id));
  }),
);

sleepScheduleRouter.delete(
  "/api/sleep-schedule/wake",
  asyncHandler(async (req, res) => {
    const found = await who(req, res);
    if (!found) return;
    const state = await exclusive(async () => {
      const current = await loadState();
      const schedule = ledgerOf(current, found.id).sleep;
      if (schedule?.wakeUntil) {
        setLedger(current, found.id, { sleep: { ...schedule, wakeUntil: null } });
        logAccount(current, { accountId: found.id, actorId: found.userId, kind: "sleep_changed", detail: "Woken previews sent back to sleep" });
        await saveState(current);
      }
      refreshSleepingRepos(current);
      return current;
    });
    sendJson(res, view(state, found.id));
  }),
);

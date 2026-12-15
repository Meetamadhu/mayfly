/**
 * Client sleep schedules: parsing, quiet hours in the client's own time zone (nights across midnight, days off),
 * when previews may wake again, wake-early, and the in-memory list the preview proxy reads.
 * Run with: npx tsx scripts/test-sleep-schedule-unit.ts
 */
import assert from "node:assert/strict";
import {
  asSleepSchedule,
  describeSleep,
  isValidTimezone,
  parseSleepSchedule,
  quietAt,
  quietHoursPerWeek,
  refreshSleepingRepos,
  repoAsleepOnSchedule,
  sleepMessage,
  sleepNow,
  type SleepSchedule,
} from "../src/lib/sleep-schedule";
import type { State } from "../src/lib/store";

const at = (iso: string) => Date.parse(iso);
const parse = (input: unknown) => {
  const result = parseSleepSchedule(input, "2026-12-15T00:00:00.000Z");
  assert.ok(result.ok, JSON.stringify(result));
  return result.schedule as SleepSchedule;
};

// Parsing: strict, nothing clamped.
const kolkata = parse({ timezone: "Asia/Kolkata", nights: { from: "20:00", to: "08:00" }, daysOff: [6, 0, 6] });
assert.deepEqual(kolkata.daysOff, [0, 6], "days are de-duplicated and sorted");
assert.equal(kolkata.wakeUntil, null);
assert.equal(parseSleepSchedule({ off: true }).ok && (parseSleepSchedule({ off: true }) as { schedule: unknown }).schedule, null);
for (const bad of [
  null,
  [],
  "x",
  { timezone: "Mars/Base", nights: { from: "20:00", to: "08:00" } },
  { timezone: "../../etc", daysOff: [0] },
  { timezone: "UTC" },
  { timezone: "UTC", nights: { from: "25:00", to: "08:00" } },
  { timezone: "UTC", nights: { from: "8:00", to: "20:00" } },
  { timezone: "UTC", nights: { from: "08:00", to: "08:00" } },
  { timezone: "UTC", nights: "20-08" },
  { timezone: "UTC", daysOff: [7] },
  { timezone: "UTC", daysOff: [1.5] },
  { timezone: "UTC", daysOff: "0,6" },
  { timezone: "UTC", daysOff: [0, 1, 2, 3, 4, 5, 6] },
  { timezone: "UTC", nights: { from: "00:01", to: "00:00" }, daysOff: [0, 1, 2, 3, 4, 5] },
]) {
  assert.equal(parseSleepSchedule(bad).ok, false, `refused: ${JSON.stringify(bad)}`);
}
assert.ok(isValidTimezone("Europe/London") && isValidTimezone("UTC") && !isValidTimezone("") && !isValidTimezone("x".repeat(80)));

// Quiet hours.
assert.ok(quietAt(kolkata, 2, 21 * 60), "Tuesday 21:00 is night");
assert.ok(quietAt(kolkata, 2, 7 * 60 + 59), "Tuesday 07:59 is still night");
assert.ok(!quietAt(kolkata, 2, 8 * 60), "Tuesday 08:00 is awake");
assert.ok(!quietAt(kolkata, 2, 19 * 60 + 59), "Tuesday 19:59 is awake");
assert.ok(quietAt(kolkata, 6, 12 * 60), "Saturday noon is a day off");
const daytime = parse({ timezone: "UTC", nights: { from: "01:00", to: "05:00" } });
assert.ok(quietAt(daytime, 3, 60) && !quietAt(daytime, 3, 300) && !quietAt(daytime, 3, 0), "a night that doesn't cross midnight");
assert.equal(quietHoursPerWeek(kolkata), 108, "nights 20-08 plus weekends is 108 hours a week");
assert.equal(quietHoursPerWeek(daytime), 28);

// sleepNow works in the client's time zone. 2026-12-15 is a Tuesday; Kolkata is UTC+05:30.
assert.deepEqual(sleepNow(kolkata, at("2026-12-15T06:00:00Z")), { asleep: false }, "11:30 in Kolkata is awake");
const night = sleepNow(kolkata, at("2026-12-15T16:00:00Z")); // 21:30 Tuesday in Kolkata
assert.ok(night.asleep && night.until === at("2026-12-16T02:30:00Z"), `asleep until 08:00 Wednesday Kolkata: ${JSON.stringify(night)}`);
const friday = sleepNow(kolkata, at("2026-12-18T15:00:00Z")); // 20:30 Friday
assert.ok(friday.asleep && friday.until === at("2026-12-21T02:30:00Z"), "Friday night sleeps through the weekend to Monday 08:00");
assert.deepEqual(sleepNow(undefined, at("2026-12-15T16:00:00Z")), { asleep: false }, "no schedule, never asleep");

// Wake early.
const woken = { ...kolkata, wakeUntil: "2026-12-15T17:00:00.000Z" };
assert.deepEqual(sleepNow(woken, at("2026-12-15T16:00:00Z")), { asleep: false }, "woken early");
assert.ok(sleepNow(woken, at("2026-12-15T17:00:01Z")).asleep, "asleep again once the wake ends");

// A saved schedule is read back, wake and all; a broken one is dropped.
assert.equal(asSleepSchedule(woken)?.wakeUntil, "2026-12-15T17:00:00.000Z");
assert.equal(asSleepSchedule({ ...kolkata, timezone: "Nowhere/Land" }), undefined);
assert.equal(asSleepSchedule("x"), undefined);
assert.match(describeSleep(kolkata), /^Asleep 20:00 to 08:00 every night, and all day Sun, Sat \(Asia\/Kolkata\)$/);

// The in-memory list for the proxy: only repositories owned by an account with a schedule in quiet hours.
const state = {
  environments: [],
  users: [
    { id: "u-asha", name: "Asha", email: "a@x.com", createdAt: "2026-12-01T00:00:00Z" },
    { id: "u-ben", name: "Ben", email: "b@x.com", createdAt: "2026-12-01T00:00:00Z" },
  ],
  repoOwners: { "asha/web": "u-asha", "ben/api": "u-ben", "gh:x/y": "gh:x" },
  accounts: { "u-asha": { sleep: kolkata } },
} as unknown as State;
const tuesdayNight = at("2026-12-15T16:00:00Z");
const asleep = refreshSleepingRepos(state, tuesdayNight);
assert.deepEqual([...asleep.keys()], ["asha/web"]);
assert.ok(repoAsleepOnSchedule("Asha/Web", tuesdayNight), "case doesn't matter");
assert.equal(repoAsleepOnSchedule("ben/api", tuesdayNight), null, "another client without a schedule");
assert.equal(repoAsleepOnSchedule("asha/web", at("2026-12-16T02:31:00Z")), null, "the proxy lets visits through once quiet hours end, before the next tick");
assert.match(sleepMessage(repoAsleepOnSchedule("asha/web", tuesdayNight)!), /wake at Wed 08:00 \(Asia\/Kolkata\)/);
refreshSleepingRepos(state, at("2026-12-15T06:00:00Z"));
assert.equal(repoAsleepOnSchedule("asha/web", at("2026-12-15T06:00:00Z")), null, "daytime");

console.log("sleep schedule: ok");

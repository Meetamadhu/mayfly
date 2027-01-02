/**
 * The website's numbers: what is counted and under which name, what never gets saved, and the Analytics report.
 * Run with: npx tsx scripts/test-site-stats-unit.ts
 */
import assert from "node:assert/strict";
import { asUsers } from "../src/lib/accounts";
import { analyticsOf, asRange, asStats, countError, countView, emptyStats, errorPage, errorText, KEPT_DAYS, OTHER, publicPage, sourceName } from "../src/lib/site-stats";
import type { State } from "../src/lib/store";

const DAY = 86_400_000;
const now = Date.parse("2027-01-31T12:00:00.000Z");

// Pages: public ones only, without anything private an address can carry.
assert.equal(publicPage("/"), "/");
assert.equal(publicPage("/pricing?email=a@b.com#x"), "/pricing");
assert.equal(publicPage("/blog/sleeping-previews"), "/blog/sleeping-previews");
assert.equal(publicPage("/blog/%3Cscript%3E"), "/blog");
for (const page of ["/admin", "/board", "/review/asha/shop/4", "/made-up", "pricing", 7, null]) assert.equal(publicPage(page), null, String(page));
assert.equal(errorPage("/join/one-time-token"), "/join", "a token in an address is never kept");
assert.equal(errorPage("/review/asha/shop/4"), "/review");
assert.equal(errorPage("/asha@example.com"), "Another page");

// Sources
const from = (ref: string, utm = "") => sourceName({ ref, utm }, "mayflypreviews.cv");
for (const [ref, name] of [
  ["www.google.co.in", "Google"], ["mail.google.com", "Gmail"], ["lnkd.in", "LinkedIn"], ["in.pinterest.com", "Pinterest"], ["t.co", "X"],
  ["news.example.com", "news.example.com"], ["", "Direct"], ["www.mayflypreviews.cv", "Direct"], ["accounts.google.com", "Direct"], ["10.0.0.4", "Direct"],
  ["notgoogle.com", "notgoogle.com"], ["<b>", "Direct"],
] as const) assert.equal(from(ref), name, ref);
assert.equal(from("www.google.com", "LinkedIn"), "LinkedIn", "a tagged link wins");
assert.equal(from("", "diwali-email"), "diwali-email");
assert.equal(from("", "asha@example.com"), "Direct", "an email address is not a source");
assert.equal(from("", "__proto__"), "Direct");
assert.equal(from("", "mayfly app"), "Mayfly app");

// Errors
assert.equal(errorText("Failed for asha@example.com at https://x.cv/reset?token=abc"), "Failed for [email] at https://x.cv");
assert.equal(errorText(`Bad key ${"a1".repeat(20)}`), "Bad key […]");
assert.equal(errorText("Uncaught TypeError: x is null"), "TypeError: x is null");
for (const noise of ["Script error.", "ResizeObserver loop limit exceeded", "x at chrome-extension://abc/y.js", "  ", 4]) assert.equal(errorText(noise), null, String(noise));

// Counting
const stats = emptyStats(now - 70 * DAY);
countView(stats, "/", "Google", now);
countView(stats, "/pricing", null, now);
countView(stats, "/", "LinkedIn", now - 2 * DAY);
countView(stats, "/", "LinkedIn", now - 40 * DAY);
countView(stats, "/", "constructor", now);
assert.deepEqual(stats.days["2027-01-31"], { visits: 2, views: 3, errors: 0, pages: { "/": 2, "/pricing": 1 }, sources: { Google: 1, constructor: 1 } });
for (let i = 0; i < 3; i += 1) countError(stats, { kind: "page", where: "/pricing", message: "x is not a function" }, now - DAY + i);
countError(stats, { kind: "server", where: "/api/contact", message: "POST request failed on the server (500)" }, now);
assert.deepEqual(stats.errors.map((item) => [item.where, item.count]), [["/api/contact", 1], ["/pricing", 3]], "the same error is one entry");

// Saved and read back the same; damage is dropped.
assert.deepEqual(asStats(JSON.parse(JSON.stringify(stats))), stats);
assert.deepEqual(asStats({ since: stats.since, days: { nope: {}, "2027-01-01": { visits: -4, views: "x", pages: { "/": 2.5 } } }, errors: [{ kind: "page" }, null] }).days, {
  "2027-01-01": { visits: 0, views: 0, errors: 0, pages: {}, sources: {} },
});

// It can't grow without end.
const big = emptyStats(now);
for (let i = 0; i < 500; i += 1) countView(big, `/blog/post-${i}`, `site${i}.com`, now);
assert.ok(Object.keys(big.days["2027-01-31"].pages).length <= 81 && big.days["2027-01-31"].pages[OTHER] === 420);
for (let i = 0; i < 300; i += 1) countView(big, "/", null, now + i * DAY);
assert.equal(Object.keys(big.days).length, KEPT_DAYS);
for (let i = 0; i < 90; i += 1) countError(big, { kind: "page", where: "/", message: `error ${i}` }, now + i);
assert.equal(big.errors.length, 50);

// The report
const user = (id: string, daysAgo: number, extra = {}) => ({ id, name: id, email: `${id}@example.com`, createdAt: new Date(now - daysAgo * DAY).toISOString(), ...extra });
const order = (mode: string, extra = {}) => ({ id: `o-${mode}`, amount: 500, status: "paid", mode, purpose: "credit", createdAt: new Date(now).toISOString(), ...extra });
const billing = (...orders: unknown[]) => ({ billing: { credited: 500, spent: 0, warnBelow: 0, orders } });
const feedback = (rating: number, daysAgo: number) => ({ id: "m", kind: "feedback", name: "A", email: "a@b.co", message: "", createdAt: new Date(now - daysAgo * DAY).toISOString(), read: false, rating });
const state = {
  environments: [{ id: "e", repository: "Asha/Shop" }],
  users: [
    user("asha", 1, { source: "LinkedIn" }), user("ravi", 3, { source: "Google" }), user("neha", 5), user("arjun", 6, { source: "LinkedIn" }),
    user("old", 45), user("member", 1, { teamOwnerId: "asha", source: "Direct" }),
  ],
  repoOwners: { "asha/shop": "asha", "ravi/api": "ravi" },
  accounts: { asha: billing(order("live")), ravi: billing(order("test")), neha: billing(order("live", { refunds: [{ id: "r", amount: 500, credit: 500, at: "" }] })), arjun: { welcome: { previewAt: new Date(now).toISOString() } } },
  messages: [feedback(5, 1), feedback(4, 2), feedback(4, 3), feedback(1, 60), { ...feedback(1, 1), kind: "contact", rating: undefined }],
} as unknown as State;

const report = analyticsOf(stats, state, 30, now);
assert.equal(report.days.length, 30);
assert.deepEqual([report.days[0].day, report.days[29].day], ["2027-01-02", "2027-01-31"]);
assert.deepEqual(report.visits, { now: 3, before: 1 });
assert.deepEqual(report.views, { now: 4, before: 1 });
assert.deepEqual(report.errors, { now: 4, before: 0 });
assert.deepEqual(report.signups, { now: 4, before: 1 }, "team members aren't sign-ups");
assert.deepEqual(report.sources.find((row) => row.source === "LinkedIn"), { source: "LinkedIn", visits: 1, signups: 2 });
assert.equal(report.unknownSource, 1);
assert.deepEqual(report.funnel, { visits: 3, signupsCounted: 4, signups: 4, connected: 2, previewed: 2, paid: 1 }, "test and refunded payments don't count as paying");
assert.deepEqual(report.rating, { average: 4.3, count: 3, spread: [0, 0, 0, 2, 1] });
assert.equal(analyticsOf(stats, state, 90, now).visits.before, null, "nothing to compare with before counting began");
assert.equal(analyticsOf(emptyStats(now), { environments: [] }, 7, now).rating.average, null);
assert.deepEqual(["7", "30", "90", "8", undefined].map(asRange), [7, 30, 90, 30, 30]);

// The source is kept with the account, and nothing else gets in under that name.
const saved = (source: unknown) => asUsers([{ ...user("asha", 1), source }])?.[0].source;
assert.equal(saved("news.example.com"), "news.example.com");
assert.equal(saved("<script>"), undefined);
console.log("site stats: ok");

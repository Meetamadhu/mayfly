/**
 * Usage export: a client's days and repositories only, hours rounded, cost on Pay as you go, CSV with totals.
 * Run with: npx tsx scripts/test-usage-export-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const u = await import("../src/lib/usage-export");
  const { STANDARD_RATE } = await import("../src/lib/plans");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const state = {
    environments: [],
    users: [
      { id: "u-a", name: "A", createdAt: "2026-12-01T00:00:00Z" },
      { id: "u-b", name: "B", createdAt: "2026-12-01T00:00:00Z" },
    ],
    repoOwners: { "a/web": "u-a", "b/app": "u-b" },
    accounts: { "u-a": { plan: { id: "payg", since: "2026-12-01T00:00:00Z", demo: false } } },
    usage: {
      month: "2026-12",
      awakeSeconds: 0,
      asleepSeconds: 0,
      lastSampleAt: "2026-12-03T00:00:00Z",
      days: {
        "2026-12-02": { awakeSeconds: 10800, asleepSeconds: 3600, repos: { "a/web": { awakeSeconds: 7200, asleepSeconds: 3600, awakeWeighted: 14400 }, "b/app": { awakeSeconds: 3600, asleepSeconds: 0 } } },
        "2026-12-01": { awakeSeconds: 1800, asleepSeconds: 0, repos: { "a/web": { awakeSeconds: 1800, asleepSeconds: 0 } } },
      },
    },
  } as never as Parameters<typeof u.usageRows>[0];

  check("only the client's repositories, oldest day first", () => {
    const rows = u.usageRows(state, "u-a");
    assert.deepEqual(rows.map((r) => `${r.day} ${r.repository}`), ["2026-12-01 a/web", "2026-12-02 a/web"]);
    assert.deepEqual(u.usageRows(state, "u-b").map((r) => r.repository), ["b/app"]);
  });

  check("hours, size-weighted billed hours and Pay as you go cost", () => {
    const row = u.usageRows(state, "u-a")[1];
    assert.equal(row.awakeHours, 2);
    assert.equal(row.asleepHours, 1);
    assert.equal(row.billedHours, 4);
    assert.equal(row.cost, Math.round(4 * STANDARD_RATE * 100) / 100);
  });

  check("plans that don't bill by the hour cost nothing", () => {
    assert.equal(u.usageRows(state, "u-b")[0].cost, 0);
  });

  check("CSV has a header, a row per day and repository, and totals", () => {
    const lines = u.usageCsv(u.usageRows(state, "u-a")).trim().split("\r\n");
    assert.equal(lines.length, 4);
    assert.match(lines[0], /Awake hours/);
    assert.match(lines[3], /^"Total","",2.5,1,4.5,/);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

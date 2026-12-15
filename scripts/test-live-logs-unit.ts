/**
 * Secret masking for logs, the live build log feed, new-line detection for app output, and CPU/memory history.
 * Run with: npx tsx scripts/test-live-logs-unit.ts
 */
import assert from "node:assert/strict";
import { HIDDEN, maskLine, maskLines, secretValues } from "../src/lib/log-mask";
import { buildFeed, endBuildFeed, newGateLines, pushBuildLines, resetBuildFeedsForTests, startBuildFeed, watchBuildFeed } from "../src/lib/live-logs";
import { HISTORY_MS, recordUsage, resetUsageHistoryForTests, usageHistory } from "../src/lib/usage-history";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}
// Made-up secrets, built from parts so secret scanners don't take them for real ones.
const part = (...bits: string[]) => bits.join("");

test("known values are hidden, longest first, short ones kept", () => {
  const known = secretValues(["abcd1234", "abcd1234-longer", "yes"]);
  assert.equal(maskLine("key abcd1234-longer and abcd1234, yes", known), `key ${HIDDEN} and ${HIDDEN}, yes`);
});

test("named values are hidden: KEY=..., JSON, --flag style", () => {
  assert.equal(maskLine("API_KEY=abc123def456"), `API_KEY=${HIDDEN}`);
  assert.equal(maskLine('{"password": "hunter22", "user": "bob"}'), `{"password": "${HIDDEN}", "user": "bob"}`);
  assert.equal(maskLine("STRIPE_SECRET: sk_whatever"), `STRIPE_SECRET: ${HIDDEN}`);
  assert.equal(maskLine("client_secret=xyz789&next=/"), `client_secret=${HIDDEN}&next=/`);
  assert.equal(maskLine("password=null"), "password=null", "an empty-looking value is left");
});

test("passwords in connection strings are hidden, the host stays", () => {
  assert.equal(maskLine("postgres://app:pa55word@db:5432/app"), `postgres://app:${HIDDEN}@db:5432/app`);
  assert.equal(maskLine("mongodb+srv://u:p%40ss@cluster0.example.net/x"), `mongodb+srv://u:${HIDDEN}@cluster0.example.net/x`);
  assert.equal(maskLine("GET https://example.com/a:b"), "GET https://example.com/a:b");
});

test("bearer tokens and well-known token shapes are hidden", () => {
  assert.equal(maskLine("Authorization: Bearer abcdefghijklmnop"), `Authorization: Bearer ${HIDDEN}`);
  assert.equal(maskLine("sending Bearer abcdefghijklmnop"), `sending Bearer ${HIDDEN}`);
  assert.equal(maskLine(`token ${part("ghp_", "A".repeat(36))} used`), `token ${HIDDEN} used`);
  assert.equal(maskLine(`aws ${part("AKIA", "ABCDEFGHIJKLMNOP")}`), `aws ${HIDDEN}`);
  assert.equal(maskLine(`key ${part("sk_live_", "abcdefghijklmnop")}`), `key ${HIDDEN}`);
  assert.equal(maskLine(`jwt ${part("eyJ", "hbGciOiJIUzI1", ".", "eyJzdWIiOiIx", ".", "c2lnbmF0dXJl")}`), `jwt ${HIDDEN}`);
  assert.equal(maskLine(`hook https://${part("hooks.slack.com/services/", "T000/B000/XXXX")}`), `hook https://${HIDDEN}`);
});

test("ordinary build lines are left alone", () => {
  for (const line of ["Step 3/9 : RUN npm ci", "added 120 packages in 8s", "Successfully built 1a2b3c4d", "author: Asha", "tokens: 12 parsed"]) {
    assert.equal(maskLine(line), line);
  }
});

test("a private key is hidden from BEGIN to END", () => {
  const out = maskLines(["before", "-----BEGIN RSA PRIVATE KEY-----", "MIIEow", "abc", "-----END RSA PRIVATE KEY-----", "after"]);
  assert.deepEqual(out, ["before", `${HIDDEN} (a private key)`, "after"]);
});

test("long lines are cut", () => {
  assert.equal(maskLine("x".repeat(3000)).length, 1001);
});

test("build feed: start, masked lines, watchers, end, next build resets", () => {
  resetBuildFeedsForTests();
  const heard: string[] = [];
  const stop = watchBuildFeed("e1", (event) => heard.push(event.kind === "line" ? event.line.text : event.kind));
  startBuildFeed("e1", { SECRET_ARG: "topsecretvalue" });
  pushBuildLines("e1", ["Step 1", "echo topsecretvalue", "", "API_TOKEN=abcdefgh"]);
  endBuildFeed("e1", false);
  pushBuildLines("e1", ["after the end"]);
  const feed = buildFeed("e1");
  assert.ok(feed);
  assert.deepEqual(feed.lines.map((l) => l.text), ["Step 1", `echo ${HIDDEN}`, `API_TOKEN=${HIDDEN}`]);
  assert.deepEqual(feed.lines.map((l) => l.n), [1, 2, 3]);
  assert.equal(feed.ok, false);
  assert.deepEqual(heard, ["reset", "Step 1", `echo ${HIDDEN}`, `API_TOKEN=${HIDDEN}`, "end"]);
  startBuildFeed("e1");
  assert.equal(buildFeed("e1")?.lines.length, 0);
  assert.equal(heard.at(-1), "reset");
  stop();
  assert.equal(buildFeed("nobody"), null);
});

test("build feed keeps the last 1000 lines", () => {
  resetBuildFeedsForTests();
  startBuildFeed("e2");
  pushBuildLines("e2", Array.from({ length: 1500 }, (_, i) => `line ${i}`));
  const feed = buildFeed("e2")!;
  assert.equal(feed.lines.length, 1000);
  assert.equal(feed.lines[0].text, "line 500");
});

test("new app lines: by the gate's count", () => {
  assert.deepEqual(newGateLines({ lines: ["a", "b"], seq: 2 }, null), { lines: ["a", "b"], reset: true });
  assert.deepEqual(newGateLines({ lines: ["a", "b", "c", "d"], seq: 4 }, { seq: 2, lines: ["a", "b"] }), { lines: ["c", "d"], reset: false });
  assert.deepEqual(newGateLines({ lines: ["a", "b"], seq: 2 }, { seq: 2, lines: ["a", "b"] }), { lines: [], reset: false });
  // The gate keeps 300; more than that arrived between two reads.
  assert.deepEqual(newGateLines({ lines: ["x", "y"], seq: 900 }, { seq: 10, lines: [] }), { lines: ["x", "y"], reset: false });
  assert.deepEqual(newGateLines({ lines: ["new"], seq: 1 }, { seq: 50, lines: ["old"] }), { lines: ["new"], reset: true });
});

test("new app lines: older gates without a count", () => {
  assert.deepEqual(newGateLines({ lines: ["b", "c", "d"] }, { seq: null, lines: ["a", "b", "c"] }), { lines: ["d"], reset: false });
  assert.deepEqual(newGateLines({ lines: ["z"] }, { seq: null, lines: ["a"] }), { lines: ["z"], reset: true });
});

test("usage history: per pull request, two hours, oldest first", () => {
  resetUsageHistoryForTests();
  const deployment = { deploymentId: "d1", repository: "Asha/Web", prNumber: 3 } as never;
  const t0 = 1_000_000_000_000;
  recordUsage([deployment], new Map([["d1", { cpuPercent: 10, memUsedBytes: 100, memLimitBytes: 1000, memPercent: 10 }]]), t0);
  recordUsage([deployment], new Map(), t0 + 30_000); // asleep: no reading
  recordUsage([deployment], new Map([["d1", { cpuPercent: 20, memUsedBytes: 200, memLimitBytes: 1000, memPercent: 20 }]]), t0 + 60_000);
  const list = usageHistory("asha/web", 3, t0 + 60_000);
  assert.deepEqual(list.map((s) => s.cpuPercent), [10, 20]);
  recordUsage([deployment], new Map([["d1", { cpuPercent: 30, memUsedBytes: 300, memLimitBytes: 1000, memPercent: 30 }]]), t0 + HISTORY_MS + 30_000);
  assert.deepEqual(usageHistory("asha/web", 3, t0 + HISTORY_MS + 30_000).map((s) => s.cpuPercent), [20, 30]);
  assert.deepEqual(usageHistory("asha/web", 4), []);
});

console.log(`\n${passed} live log unit checks passed.`);

/**
 * Client chat alerts (Discord / Slack webhooks): which links are accepted (no SSRF), how saved links are masked,
 * when credit alerts fire, and what is posted. No network: fetch is faked.
 * Run with: npx tsx scripts/test-chat-alerts-unit.ts
 */
import assert from "node:assert/strict";

process.env.PREVIEW_BASE_URL = "https://mayfly.test";

const DISCORD = "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-abcdefghij";
// A made-up link, built from parts so secret scanners don't take it for a real one.
const SLACK = ["https://hooks.slack.com/services", "T0ABCDEF1", "B0ABCDEF2", "abcdefghijklmnopqrstuvwx"].join("/");

async function main() {
  const { asChatHooks, checkHook, creditChatStep, creditChatText, maskHook, postChat, postToAccount } = await import("../src/lib/chat-alerts");
  const { asAccounts } = await import("../src/lib/ledger");
  let passed = 0;
  const ok = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok  ${name}`);
  };

  ok("real Discord and Slack webhook links are accepted", () => {
    assert.deepEqual(checkHook("discord", DISCORD), { url: DISCORD });
    assert.deepEqual(checkHook("discord", ` ${DISCORD.replace("discord.com", "discordapp.com")} `), { url: DISCORD.replace("discord.com", "discordapp.com") });
    assert.deepEqual(checkHook("discord", DISCORD.replace("/api/", "/api/v10/")), { url: DISCORD.replace("/api/", "/api/v10/") });
    assert.deepEqual(checkHook("slack", SLACK), { url: SLACK });
    // A query string is dropped.
    assert.deepEqual(checkHook("discord", `${DISCORD}?wait=true`), { url: DISCORD });
  });

  ok("anything that could point the server elsewhere is refused", () => {
    const bad: [string, string][] = [
      ["discord", DISCORD.replace("https:", "http:")],
      ["discord", DISCORD.replace("discord.com", "discord.com:8443")],
      ["discord", DISCORD.replace("https://", "https://user:pass@")],
      ["discord", DISCORD.replace("discord.com", "discord.com.evil.test")],
      ["discord", DISCORD.replace("discord.com", "evil-discord.com")],
      ["discord", DISCORD.replace("discord.com", "169.254.169.254")],
      ["discord", "https://discord.com/api/webhooks/../../internal"],
      ["discord", "https://discord.com/invite/abc"],
      ["discord", SLACK],
      ["slack", DISCORD],
      ["slack", SLACK.replace("hooks.slack.com", "hooks.slack.com.evil.test")],
      ["slack", SLACK.replace("hooks.slack.com", "127.0.0.1")],
      ["slack", "https://hooks.slack.com/workflows/abc"],
      ["slack", `${SLACK}#frag`],
      ["slack", SLACK.replace("https://hooks.slack.com", "http://localhost")],
      ["slack", "not a link"],
      ["slack", ""],
      ["slack", `${SLACK}${"x".repeat(400)}`],
    ];
    for (const [channel, url] of bad) assert.ok("error" in checkHook(channel as "discord" | "slack", url), `${channel} ${url}`);
    assert.ok("error" in checkHook("discord", 42));
  });

  ok("saved links are masked: the token never comes back", () => {
    const discord = maskHook(DISCORD)!;
    assert.equal(discord, "discord.com/api/webhooks/1234…");
    assert.ok(!discord.includes("AbCdEf"));
    const slack = maskHook(SLACK)!;
    assert.equal(slack, "hooks.slack.com/services/T0AB…");
    assert.ok(!slack.includes("abcdefgh") && !slack.includes("B0ABCDEF2"));
    assert.equal(maskHook(undefined), null);
  });

  ok("stored hooks are re-checked when the state is read", () => {
    assert.deepEqual(asChatHooks({ discord: DISCORD, slack: "https://evil.test/x", alerted: "low" }), { discord: DISCORD, alerted: "low" });
    assert.equal(asChatHooks({ slack: "http://10.0.0.1/" }), undefined);
    assert.equal(asChatHooks("x"), undefined);
    const accounts = asAccounts({ "u-1": { chat: { slack: SLACK, alerted: "nope" } } })!;
    assert.deepEqual(accounts["u-1"].chat, { slack: SLACK });
  });

  ok("credit alerts: once when low, once when out, again after a top-up", () => {
    const low = { level: "low" as const, credit: 150, warnBelow: 200 };
    const out = { level: "out" as const, credit: -2, warnBelow: 200 };
    assert.deepEqual(creditChatStep(undefined, null), { send: false, alerted: undefined });
    assert.deepEqual(creditChatStep(undefined, low), { send: true, alerted: "low" });
    assert.deepEqual(creditChatStep("low", { ...low, credit: 120 }), { send: false, alerted: "low" });
    assert.deepEqual(creditChatStep("low", out), { send: true, alerted: "out" });
    assert.deepEqual(creditChatStep("out", out), { send: false, alerted: "out" });
    // Out straight from fine sends "out" once.
    assert.deepEqual(creditChatStep(undefined, out), { send: true, alerted: "out" });
    // A small top-up back to low doesn't send "low" again; a full top-up clears it.
    assert.deepEqual(creditChatStep("out", low), { send: false, alerted: "low" });
    assert.deepEqual(creditChatStep("low", null), { send: false, alerted: undefined });
  });

  ok("credit messages say what happened and where to add credit", () => {
    const low = creditChatText({ level: "low", credit: 150.4, warnBelow: 200 }, "https://mayfly.test");
    assert.match(low.title, /running low/);
    assert.ok(low.lines.join("\n").includes("₹150 left") && low.lines.join("\n").includes("https://mayfly.test/checkout"));
    const out = creditChatText({ level: "out", credit: -12.5, warnBelow: 200 }, "https://mayfly.test");
    assert.match(out.title, /run out/);
    assert.ok(out.lines[0].startsWith("-₹13 left"));
  });

  type Call = { url: string; init: RequestInit };
  const calls: Call[] = [];
  const fakeFetch = (status: number) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(null, { status });
    }) as typeof fetch;

  const discordSent = await postChat("discord", DISCORD, "a preview failed to build", ["acme/app #4 @everyone", "boom"], fakeFetch(204));
  ok("Discord gets content with mentions turned off, and redirects aren't followed", () => {
    assert.deepEqual(discordSent, { ok: true, status: 204 });
    const call = calls.at(-1)!;
    assert.equal(call.url, DISCORD);
    assert.equal(call.init.redirect, "error");
    const body = JSON.parse(String(call.init.body));
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.ok(body.content.startsWith("Mayfly: a preview failed to build"));
    assert.ok(!body.content.includes("@everyone"));
  });

  const slackSent = await postChat("slack", SLACK, "test message", ["<!channel> hi"], fakeFetch(200));
  ok("Slack gets plain text with channel pings escaped", () => {
    assert.equal(slackSent.ok, true);
    const body = JSON.parse(String(calls.at(-1)!.init.body));
    assert.ok(typeof body.text === "string" && body.text.includes("&lt;!channel&gt;"));
  });

  const refused = await postChat("slack", SLACK, "x", [], fakeFetch(404));
  const before = calls.length;
  const badLink = await postChat("slack", "https://169.254.169.254/latest", "x", [], fakeFetch(200));
  ok("a refused or bad link is reported, never thrown, and a bad link is never fetched", () => {
    assert.deepEqual(refused, { ok: false, status: 404 });
    assert.equal(badLink.ok, false);
    assert.equal(calls.length, before);
  });

  const thrown = await postChat("discord", DISCORD, "x", [], (async () => {
    throw new Error("network down");
  }) as typeof fetch);
  const both = await postToAccount({ discord: DISCORD, slack: SLACK, alerted: "low" }, "x", [], fakeFetch(200));
  const none = await postToAccount(undefined, "x", [], fakeFetch(200));
  ok("posting to an account sends to each channel it set", () => {
    assert.equal(thrown.ok, false);
    assert.deepEqual(both, [
      { channel: "discord", ok: true },
      { channel: "slack", ok: true },
    ]);
    assert.deepEqual(none, []);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

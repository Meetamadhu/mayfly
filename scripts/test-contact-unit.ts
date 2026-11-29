/**
 * Contact us without a server: checking what visitors send, saved messages, the 200-message cap and rate limits.
 * Run with: npx tsx scripts/test-contact-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const c = await import("../src/lib/contact");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };

  check("a normal message is accepted and tidied", () => {
    const r = c.parseContact({ name: "  Asha   Rao ", email: " asha@example.com ", message: "Hello there,\r\nwe want a pilot." });
    assert.ok(r.ok);
    if (r.ok) assert.deepEqual(r.value, { name: "Asha Rao", email: "asha@example.com", message: "Hello there,\nwe want a pilot." });
  });

  check("each field is checked, with a plain reason", () => {
    const bad = (body: unknown, field: string) => {
      const r = c.parseContact(body);
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.field, field);
    };
    bad({ email: "a@b.co", message: "long enough message" }, "name");
    bad({ name: "x".repeat(81), email: "a@b.co", message: "long enough message" }, "name");
    bad({ name: "A", message: "long enough message" }, "email");
    bad({ name: "A", email: "not-an-email", message: "long enough message" }, "email");
    bad({ name: "A", email: `${"a".repeat(195)}@b.com`, message: "long enough message" }, "email");
    bad({ name: "A", email: "a@b.co", message: "short" }, "message");
    bad({ name: "A", email: "a@b.co", message: "x".repeat(2001) }, "message");
    bad(null, "name");
    bad({ name: 5, email: [], message: {} }, "name");
  });

  check("control characters are dropped, line breaks kept", () => {
    const r = c.parseContact({ name: "A\u0000B\u001b", email: "a@b.co", message: "line one\u0007\n\n\n\n\n\nline two\ttab" });
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.value.name, "A B");
      assert.equal(r.value.message, "line one\n\n\nline two\ttab");
    }
  });

  check("new messages go on top, unread, and only the newest 200 are kept", () => {
    let list: import("../src/lib/contact").ContactMessage[] | undefined;
    for (let i = 0; i < 205; i += 1) list = c.addMessage(list, { name: `n${i}`, email: "a@b.co", message: "hello world!" }, 1_000 + i).messages;
    assert.equal(list!.length, 200);
    assert.equal(list![0].name, "n204");
    assert.equal(list![199].name, "n5");
    assert.equal(list![0].read, false);
    assert.match(list![0].id, /^[0-9a-f-]{36}$/);
  });

  check("saved messages load, damaged ones are dropped", () => {
    const good = c.addMessage(undefined, { name: "A", email: "a@b.co", message: "hello world!" }).message;
    const loaded = c.asMessages([good, { ...good, id: "bad" }, { ...good, createdAt: "nope" }, null, "x", { ...good, id: good.id.replace(/./, "f"), read: "yes" }]);
    assert.equal(loaded!.length, 2);
    assert.equal(loaded![1].read, false);
    assert.equal(c.asMessages("nope"), undefined);
  });

  check("the rate limit allows the set number per window, then frees up", () => {
    const allow = c.createLimiter(3, 1000);
    assert.deepEqual([allow("ip", 0), allow("ip", 1), allow("ip", 2), allow("ip", 3)], [true, true, true, false]);
    assert.equal(allow("other", 3), true);
    assert.equal(allow("ip", 1001), true);
  });

  console.log(`\n${passed} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

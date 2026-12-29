/**
 * Contact us without a server: checking what visitors send, saved messages, the 200-message cap and rate limits.
 * Run with: npx tsx scripts/test-contact-unit.ts
 */
import assert from "node:assert/strict";
import { applicantEmail } from "../src/lib/applicant-email";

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

  check("messages saved before feedback existed load as Contact", () => {
    const { kind: _kind, ...old } = c.addMessage(undefined, { name: "A", email: "a@b.co", message: "hello world!" }).message;
    const loaded = c.asMessages([old]);
    assert.equal(loaded![0].kind, "contact");
    assert.equal(loaded![0].rating, undefined);
  });

  check("feedback keeps its rating, account and page when saved and loaded", () => {
    const saved = c.addMessage(undefined, { kind: "feedback", name: "A", email: "a@b.co", message: "", rating: 4, userId: "u-1", page: "/board" }).message;
    const [loaded] = c.asMessages([saved])!;
    assert.deepEqual(
      { kind: loaded.kind, rating: loaded.rating, userId: loaded.userId, page: loaded.page, message: loaded.message },
      { kind: "feedback", rating: 4, userId: "u-1", page: "/board", message: "" },
    );
    const [noRating] = c.asMessages([{ ...saved, rating: 9 }])!;
    assert.equal(noRating.kind, "contact", "feedback with a broken rating isn't shown as feedback");
  });

  check("feedback: rating 1 to 5 (whole numbers), comment up to 1000 characters, page a path", () => {
    for (const rating of [0, 6, 2.5, "3", null, undefined]) assert.equal(c.parseFeedback({ rating }).ok, false, `rating ${String(rating)}`);
    const ok = c.parseFeedback({ rating: 5, comment: "  great\r\n ", page: "/board" });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.value, { rating: 5, comment: "great", page: "/board" });
    assert.ok(c.parseFeedback({ rating: 1 }).ok);
    assert.ok(c.parseFeedback({ rating: 3, comment: "x".repeat(1000) }).ok);
    const long = c.parseFeedback({ rating: 3, comment: "x".repeat(1001) });
    assert.equal(long.ok, false);
    if (!long.ok) assert.equal(long.field, "comment");
    for (const page of ["https://evil.example", "//evil.example", `/${"x".repeat(200)}`, 5]) {
      const r = c.parseFeedback({ rating: 3, page });
      assert.equal(r.ok, false, `page ${String(page)}`);
    }
    assert.equal(c.parseFeedback({ rating: 3, comment: 42 }).ok, false);
  });

  check("the feedback email: subject, plain-text body and Reply-To", () => {
    const { message } = c.addMessage(undefined, { kind: "feedback", name: "Asha Rao", email: "asha@example.com", message: "Quick previews.", rating: 4, userId: "u-1", page: "/board" }, Date.parse("2026-12-21T18:00:00Z"));
    const mail = c.feedbackEmail(message);
    assert.equal(mail.subject, "Mayfly feedback: 4/5 from Asha Rao");
    assert.equal(mail.replyTo, "asha@example.com");
    for (const part of ["Rating: 4/5 (Good)", "Quick previews.", "Page: /board", "From: Asha Rao <asha@example.com>", "Time: Mon, 21 Dec 2026 18:00:00 GMT"]) {
      assert.ok(mail.text.includes(part), part);
    }
    const bare = c.feedbackEmail(c.addMessage(undefined, { kind: "feedback", name: "Gh User", email: "@ghuser", message: "", rating: 1 }).message);
    assert.equal(bare.replyTo, undefined, "no Reply-To without a real address");
    assert.ok(bare.text.includes("(no comment)") && bare.text.includes("Page: (not given)"));
    assert.deepEqual(c.feedbackRecipients({ FEEDBACK_EMAIL_TO: " feedback@mayflypreviews.cv, nope, b@c.de " }), ["feedback@mayflypreviews.cv", "b@c.de"]);
    assert.deepEqual(c.feedbackRecipients({}), []);
  });

  check("the contact email: subject, plain-text body and Reply-To", () => {
    const { message } = c.addMessage(undefined, { name: "Asha Rao", email: "asha@example.com", message: "Team pilot\nCan we see a demo?" }, Date.parse("2026-12-21T18:00:00Z"));
    const mail = c.contactEmail(message);
    assert.equal(mail.subject, "Mayfly contact: message from Asha Rao");
    assert.equal(mail.replyTo, "asha@example.com");
    for (const part of ["Team pilot\nCan we see a demo?", "From: Asha Rao <asha@example.com>", "Time: Mon, 21 Dec 2026 18:00:00 GMT"]) {
      assert.ok(mail.text.includes(part), part);
    }
    // The form's own check lets through addresses with characters that could add a second recipient: no Reply-To then.
    assert.equal(c.contactEmail({ ...message, email: "a@b.co,c@d.co" }).replyTo, undefined);
    assert.deepEqual(c.contactRecipients({ CONTACT_EMAIL_TO: "hello@mayflypreviews.cv, nope" }), ["hello@mayflypreviews.cv"]);
    assert.deepEqual(c.contactRecipients({ FEEDBACK_EMAIL_TO: "b@c.de" }), [], "feedback's address isn't used for contact messages");
  });

  check("the job application email: subject, body, Reply-To, and where it goes", () => {
    const application = { id: "a", jobId: "j", jobTitle: "Full-stack developer", name: "Ira", email: "ira@example.com", phone: "+91 98765 43210", link: "", note: "", resume: { file: "f.pdf", name: "Ira.pdf", size: 9 }, createdAt: "2026-12-29T05:00:00.000Z", status: "new" as const };
    const mail = c.applicationEmail(application);
    assert.equal(mail.subject, "Job application: Ira for Full-stack developer");
    assert.equal(mail.replyTo, "ira@example.com");
    for (const part of ["Email: ira@example.com", "Phone: +91 98765 43210", "Resume: attached"]) assert.ok(mail.text.includes(part), part);
    assert.equal(c.applicationEmail({ ...application, email: "a@b.co,c@d.co" }).replyTo, undefined);
    assert.deepEqual(c.applicationRecipients({}), ["hr@mayflypreviews.cv"], "the HR address unless another is set");
    assert.deepEqual(c.applicationRecipients({ APPLICATION_EMAIL_TO: "jobs@b.co" }), ["jobs@b.co"]);
    assert.deepEqual(c.applicationRecipients({ APPLICATION_EMAIL_TO: "" }), [], "set but empty sends none");
  });

  check("the applicant's confirmation: what it says, and that it can't carry someone else's text", () => {
    const mail = applicantEmail({ name: "Zoë Rao", jobTitle: "R&D <lead>", resume: { file: "f.pdf", name: "x.pdf", size: 1 } }, "hr@b.co");
    assert.equal(mail.subject, "We've received your application: R&D <lead>");
    assert.equal(mail.replyTo, "hr@b.co");
    assert.ok(mail.text.startsWith("Hi Zoë,") && mail.text.includes("and your resume"));
    assert.ok(mail.html.includes("R&#38;D &#60;lead&#62;") && !mail.html.includes("<lead>"));
    const spam = applicantEmail({ name: "https://evil.example/win", jobTitle: "Dev" });
    assert.ok(spam.text.startsWith("Hello,") && !spam.text.includes("evil") && !spam.html.includes("evil"));
    assert.ok(!spam.text.includes("reply to this email") && !("replyTo" in spam), "no reply offer without a hiring address");
    assert.ok(c.isMailAddress("a@b.co") && !c.isMailAddress("a@b.co,c@d.co"));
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

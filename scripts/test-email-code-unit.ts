import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as a from "../src/lib/accounts";
import { asEmailCode, cleanCode, codeEmail, codeFits, codeWaits, MAX_CODE_TRIES, newEmailCode } from "../src/lib/email-code";
import { rejectionEmail } from "../src/lib/rejection-email";
import { repoAnswerEmail } from "../src/lib/repo-answer-email";
import { applicationMatches, type JobApplication } from "../src/lib/site-content";

process.env.MAYFLY_SESSION_SECRET = "a secret only for this test";
const key = a.emailCodeKey()!;
const asha = { id: "u-asha", email: "asha@example.com" };
const now = Date.parse("2027-01-02T10:00:00Z");

describe("emailed codes", () => {
  it("fit only the person, the address and the key they were made for", () => {
    const { code, saved } = newEmailCode(key, asha, now);
    assert.match(code, /^\d{6}$/);
    assert.ok(!JSON.stringify(saved).includes(code));
    assert.equal(codeFits(key, asha, saved, code), true);
    assert.equal(codeFits(key, { ...asha, id: "u-ravi" }, saved, code), false);
    assert.equal(codeFits(key, { ...asha, email: "new@example.com" }, saved, code), false);
    assert.equal(codeFits(Buffer.from("another key"), asha, saved, code), false);
  });
  it("stop working after 15 minutes or five tries", () => {
    const { saved } = newEmailCode(key, asha, now);
    assert.equal(codeWaits(saved, now + 14 * 60_000), true);
    assert.equal(codeWaits(saved, now + 15 * 60_000), false);
    assert.equal(codeWaits({ ...saved, tries: MAX_CODE_TRIES }, now), false);
    assert.equal(codeWaits(undefined, now), false);
  });
  it("are read however people type them", () => {
    for (const typed of ["012345", " 012 345 ", "012-345"]) assert.equal(cleanCode(typed), "012345");
    for (const typed of ["12345", "1234567", "12345a", 123456, null, ""]) assert.equal(cleanCode(typed), null);
  });
  it("count as used up when the saved number of tries is damaged", () => {
    const { saved } = newEmailCode(key, asha, now);
    assert.equal(asEmailCode({ ...saved, tries: -1 })?.tries, MAX_CODE_TRIES);
    assert.equal(asEmailCode({ ...saved, hash: "x" }), undefined);
  });
});

describe("accounts waiting for a code", () => {
  const made = a.createPasswordUser([], { email: asha.email, password: "long enough", confirmFirst: true });
  assert.ok(!made.exists);
  const waiting = { ...made.user, emailCode: newEmailCode(key, { id: made.user.id, email: asha.email }).saved, emailCodeAskedAt: new Date(now).toISOString() };
  it("are kept as they are when saved and read", () => {
    const read = a.asUsers([waiting])![0];
    assert.equal(read.confirmFirst, true);
    assert.deepEqual(read.emailCode, waiting.emailCode);
    assert.equal(a.asUsers([{ ...waiting, emailUnverified: undefined }])![0].confirmFirst, undefined);
  });
  it("have nothing left to ask once the address is proven", () => {
    for (const user of [a.emailProven(waiting), a.claimedByEmailOwner(waiting)]) {
      for (const field of ["emailUnverified", "confirmFirst", "emailCode", "emailCodeAskedAt"]) assert.ok(!(field in user), field);
    }
    assert.ok(a.emailProven(waiting).passwordHash, "typing the code keeps the password");
    assert.ok(!a.claimedByEmailOwner(waiting).passwordHash, "an email link doesn't");
  });
  it("a half-way sign-in is never a sign-in, nor the other kind, and runs out", () => {
    const token = a.issueConfirmToken("u-asha", now)!;
    assert.equal(a.userIdFromConfirmToken(token, now + 59 * 60_000), "u-asha");
    assert.equal(a.userIdFromConfirmToken(token, now + 61 * 60_000), null);
    assert.equal(a.userIdFromSession(token, now), null);
    assert.equal(a.userIdFromTwoStepToken(token, now), null);
    assert.equal(a.userIdFromTwoStepToken(token.replace(/^ec/, "ts"), now), null);
    assert.equal(a.userIdFromConfirmToken(a.issueTwoStepToken("u-asha", now)!.replace(/^ts/, "ec"), now), null);
  });
});

describe("what the emails say", () => {
  it("the code is in the subject, the text and the design", () => {
    const mail = codeEmail("012345");
    assert.ok([mail.subject, mail.text, mail.html].every((part) => part.includes("012345")));
  });
  it("an admin's words can't become part of the design", () => {
    const reason = `<img src=x onerror="alert(1)">`;
    const repo = repoAnswerEmail({ repository: "a/b", approved: false, building: false, reason }, { name: "<b>Asha</b> Rao" }, "https://mayfly.example");
    const job = rejectionEmail({ name: "<b>Neha</b>", jobTitle: "Engineer <x>" }, reason);
    for (const mail of [repo, job]) {
      assert.ok(mail.text.includes(reason));
      assert.ok(!/<img|<b>|<x>/.test(mail.html));
    }
  });
  it("an approval says when previews have to wait", () => {
    const say = (building: boolean) => repoAnswerEmail({ repository: "a/b", approved: true, building }, { name: "Asha" }, "https://mayfly.example").text;
    assert.match(say(true), /starts by itself/);
    assert.match(say(false), /finishing the set-up/);
  });
  it("a rejection reads well without a reason", () => {
    assert.ok(!/undefined|\n\n\n/.test(rejectionEmail({ name: "", jobTitle: "Engineer" }, "").text));
  });
});

describe("finding an applicant", () => {
  const neha: JobApplication = { id: "1", jobId: "j", jobTitle: "Full-stack engineer", name: "Neha Kulkarni", email: "neha@example.com", phone: "98765", link: "", note: "Five years of React", createdAt: "", status: "new", feedback: [{ id: "n", at: "", who: "", text: "Knows Kubernetes" }] };
  it("looks for every word, anywhere they wrote or the team did", () => {
    for (const search of ["", "neha", "REACT neha", "kubernetes", "98765", "full-stack"]) assert.equal(applicationMatches(neha, search), true, search);
    for (const search of ["ravi", "neha angular"]) assert.equal(applicationMatches(neha, search), false, search);
  });
});

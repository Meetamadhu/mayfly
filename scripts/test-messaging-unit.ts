/**
 * The parts of messaging that the end-to-end test can't see: a notification can be read by the device it's for and by
 * nobody else, and is signed with Mayfly's key; the words of an announcement can't carry HTML or headers of their own; chats
 * and deleted accounts are read back safely.
 * With MongoDB (a stand-in for its client here), chats and the rest are saved there and read back.
 * Run with: npx tsx scripts/test-messaging-unit.ts
 */
import assert from "node:assert/strict";
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { createRequire } from "node:module";
import { MongoClient } from "mongodb";
import webpush from "web-push";
import { announcementEmail, announcementNotice, asAnnouncements, checkText, withName } from "../src/lib/announcements";
import { asChats, unreadOf } from "../src/lib/chats";
import { createDoc } from "../src/lib/doc-store";
import { asDeletedAccounts, deletedRows, hiddenEmail } from "../src/lib/deleted-accounts";
import { interviewEmail, interviewTime } from "../src/lib/interview-email";
import { buildMessage } from "../src/lib/mailer";
import { asDevice, isPushAddress, pushRequest } from "../server/lib/push";

const ece = createRequire(import.meta.url)("http_ece") as { decrypt(body: Buffer, options: object): Buffer };

// ---------- Notifications ----------
const receiver = createECDH("prime256v1");
receiver.generateKeys();
const auth = randomBytes(16);
const device = asDevice("u1", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: receiver.getPublicKey("base64url"), auth: auth.toString("base64url") } });
assert.ok(device);
const keys = webpush.generateVAPIDKeys();
const request = pushRequest(device, { title: "Hello", body: "नमस्ते", url: "/board" }, keys);
assert.ok(!Buffer.from(request.body!).includes("Hello"), "the push service can't read it");
assert.deepEqual(JSON.parse(ece.decrypt(Buffer.from(request.body!), { version: "aes128gcm", privateKey: receiver, authSecret: auth.toString("base64url") }).toString("utf8")), { title: "Hello", body: "नमस्ते", url: "/board" }, "the device can");
const [, token, sent] = /^vapid t=([^,]+), k=(.+)$/.exec(String((request.headers as Record<string, string>).Authorization))!;
const [head, claims, signature] = token.split(".");
assert.equal(sent, keys.publicKey);
assert.equal(JSON.parse(Buffer.from(claims, "base64url").toString()).aud, "https://fcm.googleapis.com");
const point = Buffer.from(keys.publicKey, "base64url");
const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
assert.ok(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), "signed with Mayfly's key");
for (const good of ["https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://wns2-pn1p.notify.windows.com/w/?token=x"]) assert.ok(isPushAddress(good), good);
for (const bad of ["https://notify.windows.com.evil.example/", "https://user@fcm.googleapis.com/", "https://169.254.169.254/latest", "https://localhost/", ""]) assert.ok(!isPushAddress(bad), bad);

// ---------- Announcements ----------
assert.equal(withName("Hi {{name}} and {{ NAME }}", "Asha Rao"), "Hi Asha and Asha");
assert.equal(withName("Hi {{name}}", "$& x"), "Hi $&", "a name is put in as it is");
const text = checkText({ title: "News\r\nBcc: all@example.com", body: "<b>Hi</b> {{name}}\n\nSecond", button: { text: "Go", href: "/blog" } });
assert.ok(text.ok && !/[\r\n]/.test(text.value.title));
const mail = announcementEmail(text.value, { name: "<img src=x>" }, { baseUrl: "https://m.cv", unsubscribe: "https://m.cv/unsubscribe?u=1&t=2" });
assert.ok(!mail.html.includes("<b>Hi") && !mail.html.includes("<img") && mail.html.includes('href="https://m.cv/blog"'));
assert.ok(mail.text.includes("Stop these emails: https://m.cv/unsubscribe?u=1&t=2"));
const raw = buildMessage({ from: "a@b.co", to: ["c@d.co"], ...mail, headers: { "List-Unsubscribe": "<https://m.cv/x>\r\nBcc: z@z.co" } });
assert.ok(/^List-Unsubscribe: <https:\/\/m\.cv\/x> Bcc: z@z\.co\r$/m.test(raw) && !/^Bcc:/m.test(raw), "a header can't add another");
for (const href of ["http://x.co", "//evil.example", "javascript:alert(1)", "mailto:a@b.co"]) assert.ok(!checkText({ title: "a", body: "b", button: { text: "Go", href } }).ok, href);
assert.equal(announcementNotice({ title: "T", body: "word ".repeat(100) }, { name: "A" }).body.length, 160);
assert.deepEqual(asAnnouncements([{ id: "x" }, null, "no"]), []);

// ---------- Chats ----------
const now = Date.parse("2027-01-02T10:00:00.000Z");
const message = (from: string, at: string, words = "hi") => ({ id: at, from, at, text: words });
const chats = asChats({ u1: { messages: [message("client", "2027-01-01T10:00:00.000Z"), message("team", "2027-01-01T11:00:00.000Z"), { text: 4 }], teamRead: "2027-01-01T10:00:00.000Z" }, old: { messages: [message("client", "2025-01-01T10:00:00.000Z")] }, "../x": {} }, now);
assert.deepEqual(Object.keys(chats), ["u1"], "one left alone for a year goes");
assert.deepEqual([unreadOf(chats.u1, "client"), unreadOf(chats.u1, "team"), unreadOf(undefined, "team")], [1, 0, 0]);

// ---------- Deleted accounts ----------
assert.equal(hiddenEmail("asha@example.com"), "a•••@example.com");
const gone = { id: "u1", name: "Asha", email: "a•••@example.com", kind: "client", plan: "Sandbox", paid: false, createdAt: "2026-12-01T00:00:00.000Z", deletedAt: "2027-01-01T00:00:00.000Z", by: "self" };
assert.equal(asDeletedAccounts([gone, { ...gone, deletedAt: "2025-06-01T00:00:00.000Z" }, {}], now)?.length, 1, "entries go after a year");
assert.equal(asDeletedAccounts([{ ...gone, email: "asha@example.com" }], now)?.[0].email, undefined, "a whole email is never kept");
const log = (at: string, detail: string, actorId: string | null) => ({ at, accountId: "x", actorId, kind: "account_deleted" as const, detail });
const rows = deletedRows(asDeletedAccounts([gone], now), [log("2027-01-01T00:00:01.000Z", "Asha deleted their own account", "u1"), log("2026-11-01T00:00:00.000Z", "Mayfly deleted this account (Ravi (RK) Menon)", null)]);
assert.deepEqual(rows.map((row) => [row.name, row.by]), [["Asha", "self"], ["Ravi (RK) Menon", "admin"]], "older ones come from the activity log, without doubles");

// ---------- Interviews ----------
assert.match(interviewTime("2027-01-05T10:00:00.000Z"), /^Tuesday,? 5 January 2027 at 3:30\spm \(India time\)$/);
const invite = interviewEmail({ name: "<b>Neha</b> K", jobTitle: "Engineer" }, { id: "1", round: "Round 1", at: "2027-01-05T10:00:00.000Z", with: "", where: 'https://meet.example.com/a"b' }, "new", "hr@example.com");
assert.ok(!invite.html.includes("<b>Neha") && !invite.html.includes('a"b') && invite.replyTo === "hr@example.com");

// ---------- MongoDB ----------
async function withMongo() {
  const docs = new Map<string, Record<string, unknown>>();
  const collection = {
    findOne: async ({ _id }: { _id: string }) => docs.get(_id) ?? null,
    // As the real one does, it keeps a copy and not the object it was given.
    replaceOne: async ({ _id }: { _id: string }, doc: Record<string, unknown>) => void docs.set(_id, structuredClone({ _id, ...doc })),
  };
  const fake = MongoClient.prototype as unknown as { connect: () => Promise<unknown>; db: () => unknown };
  fake.connect = async () => undefined;
  fake.db = () => ({ collection: () => collection });
  process.env.MONGODB_URI = "mongodb://stand-in.invalid/";
  const read = (raw: unknown) => (raw ?? {}) as Record<string, number>;
  const counts = createDoc("unit", read);
  await Promise.all([1, 2, 3].map(() => counts.change((doc) => void (doc["a.b/$c"] = (doc["a.b/$c"] ?? 0) + 1))));
  await assert.rejects(counts.change((doc) => {
    doc.half = 1;
    throw new Error("stop");
  }));
  assert.deepEqual(await counts.load(), { "a.b/$c": 3 }, "changes at the same moment all count, and a failed one leaves nothing");
  // As after a restart.
  delete (globalThis as unknown as { __mayflyDocs: Record<string, unknown> }).__mayflyDocs.unit;
  assert.deepEqual(await createDoc("unit", read).load(), { "a.b/$c": 3 }, "read back from MongoDB, with names that hold dots");
}

withMongo().then(
  () => console.log("messaging: ok"),
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);

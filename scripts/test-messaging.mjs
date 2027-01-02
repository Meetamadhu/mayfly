/**
 * Announcements and live chat from end to end, with a small SMTP server here in place of the real one.
 * Announcements: only the admin can send; each person gets their own email with their name and their own unsubscribe link;
 * people who unsubscribed, are paused or never confirmed their address are left out; the number has to match what the
 * admin was shown; after several failures in a row it holds, and carries on without writing to anyone twice, also after a restart.
 * with "skip people already emailed", only people who never got one are written to.
 * Chat: an address has to be confirmed first; each person sees only their own conversation; whoever is away is told once; an admin viewing as a client can't
 * write or mark anything read; and a deleted account's chat goes with it.
 * Run: npm run build && node scripts/test-messaging.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13099. MONGODB_URI is ignored.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { check, codeFor, finish, root, server, signUp, smtpCatcher, waitFor } from "./lib/mayfly-server.mjs";

const mail = await smtpCatcher();
const app = server({
  port: 13099,
  env: { SMTP_URL: `smtp://127.0.0.1:${mail.port}`, REPORT_EMAIL_FROM: "Mayfly <mayfly@example.com>", CONTACT_EMAIL_TO: "team@example.com", FEEDBACK_EMAIL_TO: "", ANNOUNCE_PER_MINUTE: "6000" },
});
const { api, admin } = app;
const view = async () => (await api("GET", "/api/admin/announcements", undefined, admin)).json;
const latest = async () => (await view()).sent[0];
const settled = (status) => waitFor(async () => (await latest()).status === status);
const inbox = (start = 0) => mail.messages.slice(start).map((_, i) => mail.read(start + i));
const hello = { title: "Hello {{name}}", body: "Hi {{name}},\n\nMayfly is down for an hour on Sunday.", button: { text: "Read more", href: "/blog/news" } };

try {
  await app.clean();
  // These accounts are from before emailed codes: they can sign in, but nobody has confirmed their address.
  await app.start({ SMTP_URL: "" });
  const people = {};
  for (const name of ["Asha", "Ravi", "Neha", "Arjun", "Meera", "Kabir", "Zoya", "Dev"]) people[name] = await signUp(app, `${name} Test`, `${name.toLowerCase()}@example.com`);
  await app.stop();
  await app.start();
  const ids = Object.fromEntries((await view()).people.map((person) => [person.name.split(" ")[0], person.id]));

  // ---------- Who can, and what is checked ----------
  const send = (body, headers = admin) => api("POST", "/api/admin/announcements", { ...hello, audience: "clients", email: true, push: false, unconfirmed: true, ...body }, headers);
  check((await send({ expect: 8 }, {})).status === 401, "signed out, nothing can be sent");
  check((await send({ expect: 8 }, { cookie: people.Asha })).status === 401, "a client can't send either");
  check((await send({ title: "", expect: 8 })).json.field === "title", "it needs a title");
  check((await send({ button: { text: "Go", href: "javascript:alert(1)" }, expect: 8 })).json.field === "buttonHref", "the button can't run a script");
  check((await send({ email: false, expect: 8 })).status === 400, "it needs a way to be sent");
  check((await send({ unconfirmed: false, expect: 0 })).status === 400, "unconfirmed addresses aren't written to unless asked for");
  check((await send({ expect: 3 })).json.code === "changed", "a number that differs from what the admin saw stops it");

  const before = mail.messages.length;
  const test = await api("POST", "/api/admin/announcements/test", { ...hello, to: "me@example.com" }, admin);
  check(test.json.ok && mail.read(before).to === "me@example.com" && /\[Test\]/.test(mail.read(before).header("Subject")), "a test goes to one address, marked as a test", test.json);

  // ---------- Unsubscribing ----------
  const unsubscribe = async (query, body) => (await fetch(`${app.base}/api/unsubscribe${query}`, { method: "POST", headers: { "content-type": body ? "application/json" : "application/x-www-form-urlencoded" }, body: body ? JSON.stringify(body) : "List-Unsubscribe=One-Click" })).json();
  let start = mail.messages.length;
  check((await send({ audience: "chosen", people: [ids.Asha], expect: 1 })).status === 201 && (await settled("done")), "one person picked by name is written to");
  const first = mail.read(start);
  check(first.to === "asha@example.com" && /^Hello Asha$/.test(first.header("Subject")) && first.text.startsWith("Hi Asha,") && first.text.includes(`${app.base}/blog/news`), "with their name and a full link", first.text);
  const query = new URL(first.header("List-Unsubscribe").slice(1, -1)).search;
  check(first.header("List-Unsubscribe-Post") === "List-Unsubscribe=One-Click" && first.text.includes(`/unsubscribe${query}`), "and their own way out, in the mail app and in the text");
  check(!(await unsubscribe(query.replace(ids.Asha, ids.Ravi))).ok, "one person's link doesn't work for another");
  check((await fetch(`${app.base}/unsubscribe${query}`)).status === 200 && (await view()).people.find((p) => p.id === ids.Asha).block !== "unsubscribed", "only opening the page changes nothing");
  check((await unsubscribe(query)).ok && (await view()).people.find((p) => p.id === ids.Asha).block === "unsubscribed", "the mail app's button does it");
  check((await api("GET", "/api/account/notifications", undefined, { cookie: people.Asha })).json.email === false, "their account says so too");
  await api("PUT", "/api/account/notifications", { email: false }, { cookie: people.Ravi });
  check((await api("PUT", "/api/account/notifications", { email: true }, { cookie: people.Ravi, origin: "https://evil.example" })).status === 403, "another site can't change it");
  await api("POST", `/api/admin/accounts/${ids.Neha}/pause`, { paused: true }, admin);

  // ---------- Holding, and carrying on ----------
  start = mail.messages.length;
  mail.refuse = () => true;
  check((await send({ expect: 5 })).status === 201 && (await settled("held")), "five failures in a row put it on hold");
  let item = await latest();
  check(/limit exceeded/.test(item.problem) && item.left === 5 && item.failures === 0 && mail.messages.length === start, "with the reason, and everyone still to come", item);
  await app.stop();
  await app.start();
  check((await latest()).status === "held", "a restart leaves it on hold");
  mail.refuse = (to) => to.startsWith("kabir");
  check((await api("POST", `/api/admin/announcements/${item.id}/resume`, {}, admin)).json.ok && (await settled("done")), "the admin carries on");
  item = await latest();
  const got = inbox(start).map((message) => message.to).sort();
  check(got.join() === "arjun@example.com,dev@example.com,meera@example.com,zoya@example.com", "once each, and not to people who unsubscribed or are paused", got);
  check(item.emailed === 4 && item.failures === 1 && item.failed[0].name === "Kabir Test", "the one that failed is named", item);
  mail.refuse = () => false;
  check(!(await api("POST", `/api/admin/announcements/${item.id}/stop`, {}, admin)).json.ok, "one that has finished can't be stopped");

  // ---------- Only people who never got one ----------
  check((await send({ newOnly: true, expect: 3 })).json.code === "changed", "people already emailed are left out of the count when asked");
  check((await view()).people.filter((person) => person.announcedAt).map((person) => person.name.split(" ")[0]).sort().join() === "Arjun,Asha,Dev,Meera,Zoya", "the admin sees who already got one, and not the one it failed for");
  start = mail.messages.length;
  check((await send({ newOnly: true, expect: 1 })).status === 201 && (await settled("done")) && inbox(start).map((message) => message.to).join() === "kabir@example.com", "then only the one who never did is written to", inbox(start).map((message) => message.to));

  // ---------- Notifications ----------
  const key = (await api("GET", "/api/account/notifications", undefined, { cookie: people.Dev })).json.pushKey;
  check(/^[\w-]{80,}$/.test(key), "a browser gets the key it needs");
  const device = (endpoint) => ({ endpoint, keys: { p256dh: key, auth: "a".repeat(22) } });
  for (const bad of ["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x", "file:///etc/passwd"]) {
    check((await api("POST", "/api/account/push", device(bad), { cookie: people.Dev })).status === 400, `${bad} isn't taken as a device`);
  }
  check((await api("POST", "/api/account/push", device("https://fcm.googleapis.com/fcm/send/abc"), { cookie: people.Dev })).json.ok, "a real push service is");
  check((await view()).people.find((p) => p.id === ids.Dev).push === true, "and the admin sees they can be notified");
  await api("POST", "/api/account/push/off", { endpoint: "https://fcm.googleapis.com/fcm/send/abc" }, { cookie: people.Ravi });
  check((await view()).people.find((p) => p.id === ids.Dev).push === true, "someone else can't turn it off");
  await api("POST", "/api/account/push/off", { endpoint: "https://fcm.googleapis.com/fcm/send/abc" }, { cookie: people.Dev });
  check((await view()).people.find((p) => p.id === ids.Dev).push === false, "they can");

  // ---------- Chat ----------
  const dev = { cookie: people.Dev };
  const chats = async () => (await api("GET", "/api/admin/chats", undefined, admin)).json.chats;
  check((await api("GET", "/api/chat")).status === 401, "signed out, there is no chat");
  check((await api("POST", "/api/chat", { text: "Hi" }, { ...dev, origin: "https://evil.example" })).status === 403, "another site can't write for someone");
  const closed = await api("POST", "/api/chat", { text: "Hi" }, dev);
  check(closed.status === 403 && closed.json.code === "confirm_email" && (await api("GET", "/api/chat", undefined, dev)).json.confirmFirst === true, "nor can someone who hasn't confirmed their email", closed.json);
  for (const name of ["Dev", "Meera"]) {
    await api("POST", "/api/auth/email-code/send", {}, { cookie: people[name] });
    await api("POST", "/api/auth/email-code", { code: await codeFor(mail, `${name.toLowerCase()}@example.com`) }, { cookie: people[name] });
  }
  check(!("confirmFirst" in (await api("GET", "/api/chat", undefined, dev)).json), "with the emailed code typed, they can, still signed in");
  check((await api("POST", "/api/chat", { text: "  " }, dev)).status === 400 && (await api("POST", "/api/chat", { text: "a".repeat(2001) }, dev)).status === 400, "an empty or very long message is refused");
  start = mail.messages.length;
  await api("POST", "/api/chat", { text: "My preview won't start" }, dev);
  await api("POST", "/api/chat", { text: "It's asha/shop #4" }, dev);
  check(await waitFor(() => mail.messages.length > start), "the team is emailed about a new chat");
  await new Promise((resolve) => setTimeout(resolve, 300));
  check(inbox(start).filter((message) => message.to === "team@example.com").length === 1, "once, not at every message");
  check((await api("GET", "/api/admin/dashboard?part=nav", undefined, admin)).json.chats === 1, "the admin's menu counts it");
  let list = await chats();
  check(list.length === 1 && list[0].unread === 2 && list[0].name === "Dev Test", "it is in the list with two unread", list);
  check((await api("GET", `/api/admin/chats/${ids.Dev}`, undefined, dev)).status === 401, "a client can't open the admin's list");
  const opened = (await api("GET", `/api/admin/chats/${ids.Dev}`, undefined, admin)).json;
  check(opened.messages.map((m) => m.text).join("|") === "My preview won't start|It's asha/shop #4" && (await chats())[0].unread === 0, "opening it marks it read");
  await api("POST", `/api/admin/chats/${ids.Dev}`, { text: "Fixed. Try again?" }, admin);
  check((await api("GET", "/api/chat?peek=1", undefined, dev)).json.unread === 1, "the client has one unread");
  const other = (await api("GET", "/api/chat", undefined, { cookie: people.Zoya })).json;
  check(other.messages.length === 0, "another client sees none of it", other);

  // An admin looking at the site as this client.
  const viewing = await api("POST", "/api/admin/view-as", { userId: ids.Dev }, admin);
  const asDev = (viewing.res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.startsWith("mayfly_view_as="));
  check(Boolean(asDev), "an admin can view as the client", viewing.json);
  const seen = await api("GET", "/api/chat", undefined, { ...admin, cookie: asDev });
  check(seen.json.messages.length === 3 && (await api("GET", "/api/chat?peek=1", undefined, dev)).json.unread === 1, "which doesn't mark it read for them", seen.json);
  check((await api("POST", "/api/chat", { text: "x" }, { ...admin, cookie: asDev })).status === 403, "or let the admin write as them");
  const mine = (await api("GET", "/api/chat", undefined, dev)).json;
  check(mine.messages.length === 3 && mine.messages[2].from === "team" && (await api("GET", "/api/chat?peek=1", undefined, dev)).json.unread === 0, "the client reads the answer");
  let refused = 0;
  for (let i = 0; i < 25; i += 1) if ((await api("POST", "/api/chat", { text: `m${i}` }, { cookie: people.Meera })).status === 429) refused += 1;
  check(refused === 5, "one person can't send more than 20 a minute", refused);

  await app.stop();
  await app.start();
  check((await chats()).find((chat) => chat.userId === ids.Dev).last.text === "Fixed. Try again?", "chats are there after a restart");
  await api("DELETE", `/api/admin/accounts/${ids.Dev}`, {}, admin);
  check(!(await chats()).some((chat) => chat.userId === ids.Dev), "a deleted account's chat goes with it");
  await api("DELETE", `/api/admin/chats/${ids.Meera}`, undefined, admin);
  check((await chats()).length === 0 && (await api("GET", "/api/chat", undefined, { cookie: people.Meera })).json.messages.length === 0, "the admin can delete one, for both sides");
  check(!(await readFile(path.join(root, "data", "chats.json"), "utf8")).includes("preview won't"), "and nothing of it is left in the file");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  mail.close();
  await app.stop();
  await app.clean();
  finish();
}

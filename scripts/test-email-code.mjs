/**
 * Confirming an email with a 6-digit code, and the answer to a repository request, from end to end with a small SMTP
 * server here in place of the real one.
 * New accounts: no sign-in by any password route until the code is typed; wrong, used, old and other people's codes don't
 * work, and five wrong ones end a code; the address's real owner can take the account over; an admin can let someone in.
 * Older accounts: never held up, asked once. Without email set up: nobody is asked.
 * Repository requests: whoever asked is emailed the answer, with the reason when declined, and not to an unconfirmed address.
 * Run: npm run build && node scripts/test-email-code.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13100. MONGODB_URI is ignored.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { check, codeFor, cookiesOf, finish, root, server, signUp, smtpCatcher, waitFor } from "./lib/mayfly-server.mjs";

const mail = await smtpCatcher();
const app = server({ port: 13100, env: { SMTP_URL: `smtp://127.0.0.1:${mail.port}`, REPORT_EMAIL_FROM: "Mayfly <mayfly@example.com>", CONTACT_EMAIL_TO: "" } });
const { api, admin } = app;
const password = "correct horse";
const signedIn = (res) => cookiesOf(res).some((c) => c.startsWith("mayfly_user="));
const jar = (res) => ({ cookie: cookiesOf(res).join("; ") });
const join = (email, extra = {}) => api("POST", "/api/auth/signup", { name: "Test Person", email, password, ...extra });
const enter = (email, extra = {}) => api("POST", "/api/auth/password", { email, password, ...extra });
const type = (code, cookies, extra = {}) => api("POST", "/api/auth/email-code", { code, ...extra }, cookies);
const not = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
const saved = async (email) => JSON.parse(await readFile(path.join(root, "data", "state.json"), "utf8")).users.find((user) => user.email === email);

try {
  await app.clean();
  await app.start({ SMTP_URL: "" });
  const older = await signUp(app, "Older Client", "older@example.com");
  check((await enter("older@example.com")).json.next === "/board", "without email set up, nobody is asked for a code");
  await app.stop();
  await app.start();

  // ---------- A new account ----------
  const made = await join("asha@example.com", { next: "/billing" });
  check(made.status === 201 && made.json.confirm === true && made.json.next === "/signin/confirm?next=%2Fbilling" && !signedIn(made.res), "a new account goes to the code page, not signed in", made.json);
  const asha = jar(made.res);
  const code = await codeFor(mail, "asha@example.com");
  check(!JSON.stringify(made.json).includes(code) && !JSON.stringify(await saved("asha@example.com")).includes(code), "the code is only in the email: not in the answer, nor saved as it is");
  check((await fetch(`${app.base}${made.json.next}`)).status === 200, "the page opens");
  for (const url of ["/api/billing", "/api/repos", "/api/chat", "/api/team"]) check((await api("GET", url, undefined, asha)).status === 401, `${url} stays shut until then`);
  const again = await enter("asha@example.com", { next: "/board" });
  check(again.json.confirm === true && !signedIn(again.res) && mail.messages.length === 1, "the right password alone doesn't sign in, and doesn't send a second code while one waits", again.json);
  check((await enter("asha@example.com", { password: "wrong password" })).status === 401, "a wrong password doesn't get that far");
  const state = (await api("GET", "/api/auth/email-code", undefined, asha)).json;
  check(state.email === "asha@example.com" && state.sent && !state.signedIn && !state.confirmed, "the page knows whose email it is and that a code was sent", state);
  check((await api("GET", "/api/auth/email-code")).status === 401 && (await type(code, {})).status === 401, "without this browser's sign-up, the code does nothing");
  check((await type(code, { ...asha, origin: "https://evil.example" })).status === 403, "nor from another site");
  check((await type("12 34", asha)).json.code === "invalid" && (await type(not(code), asha)).json.code === "wrong", "a short or wrong code is refused");

  const ravi = jar((await join("ravi@example.com")).res);
  const raviCode = await codeFor(mail, "ravi@example.com");
  check(raviCode === code || (await type(raviCode, asha)).status === 400, "one person's code doesn't work for another");

  const done = await type(`${code.slice(0, 3)} ${code.slice(3)}`, asha, { next: "/billing" });
  check(done.json.ok && done.json.next === "/billing" && signedIn(done.res), "the right one signs in and carries on where they were going", done.json);
  const me = await api("GET", "/api/auth/session", undefined, jar(done.res));
  check(me.json.signedIn && me.json.user.email === "asha@example.com" && !me.json.confirmEmail && me.json.hasPassword, "as themselves, with their password", me.json);
  check(!(await saved("asha@example.com")).emailUnverified && !(await saved("asha@example.com")).emailCode, "the address counts as confirmed from now on");
  check(signedIn((await enter("asha@example.com")).res), "and the password signs in as usual");
  check(!(await type(code, asha)).json.ok, "a code works once");

  // ---------- Guessing, and new codes ----------
  let last;
  for (let i = 0; i < 5; i += 1) last = await type(not(raviCode), ravi);
  check(last.json.code === "over" && (await type(raviCode, ravi)).json.code === "over", "five wrong tries end a code, even for the right digits", last.json);
  check((await api("POST", "/api/auth/email-code/send", {}, ravi)).json.ok, "a new one can be sent");
  await waitFor(async () => (await codeFor(mail, "ravi@example.com")) !== raviCode);
  const fresh = await codeFor(mail, "ravi@example.com");
  check(fresh === raviCode || !(await type(raviCode, ravi)).json.ok, "which replaces the old one");
  await api("POST", "/api/auth/email-code/send", {}, ravi);
  check((await api("POST", "/api/auth/email-code/send", {}, ravi)).status === 429, "only a few in ten minutes");
  check((await type(await codeFor(mail, "ravi@example.com"), ravi)).json.ok, "and the newest works");

  // ---------- Someone else's address ----------
  const squatter = jar((await join("victim@example.com")).res);
  const victimCode = await codeFor(mail, "victim@example.com");
  await api("POST", "/api/auth/forgot", { email: "victim@example.com" });
  await waitFor(() => mail.messages.some((message, i) => message.to === "victim@example.com" && /reset\?token=/.test(mail.read(i).text)));
  const reset = /reset\?token=([\w%-]+)/.exec(mail.messages.map((_, i) => mail.read(i)).findLast((message) => message.to === "victim@example.com").text)[1];
  check((await api("POST", `/api/auth/reset/${reset}`, { password: "the owner's own" })).json.ok, "the address's owner takes the account with a reset link");
  check((await type(victimCode, squatter)).status === 401, "which ends the sign-up that used their address");
  check(signedIn((await enter("victim@example.com", { password: "the owner's own" })).res) && !signedIn((await enter("victim@example.com")).res), "only their password works, with no code to type");

  // ---------- The emailed sign-in link ----------
  const link = (email) => api("POST", "/api/auth/email", { email, name: "Someone", create: true });
  const [taken, free] = [await link("asha@example.com"), await link("nobody@example.com")];
  check(taken.status === 200 && taken.status === free.status && JSON.stringify(taken.json) === JSON.stringify(free.json), "creating an account by email answers the same whether or not the address has one", [taken.json, free.json]);

  // ---------- When email fails ----------
  mail.refuse = (to) => to === "stuck@example.com";
  const stuck = await join("stuck@example.com");
  check(stuck.status === 201 && stuck.json.confirm === true && !(await api("GET", "/api/auth/email-code", undefined, jar(stuck.res))).json.sent, "a code that couldn't be sent doesn't lose the account, and the page knows");
  check((await api("POST", "/api/auth/email-code/send", {}, jar(stuck.res))).json.code === "send_failed", "trying again says it didn't go");
  const id = (await saved("stuck@example.com")).id;
  await api("POST", `/api/admin/accounts/${id}/password`, { password: "from the admin" }, admin);
  check(signedIn((await enter("stuck@example.com", { password: "from the admin" })).res), "the admin lets them in by setting a password");
  mail.refuse = () => false;

  // ---------- An account from before codes ----------
  const first = await enter("older@example.com", { next: "/team" });
  check(signedIn(first.res) && first.json.next === "/signin/confirm?next=%2Fteam", "an older account signs in and is asked to confirm", first.json);
  check((await enter("older@example.com", { next: "/team" })).json.next === "/team", "once, not every time");
  const before = mail.messages.length;
  check((await api("GET", "/api/auth/email-code", undefined, { cookie: older })).json.signedIn === true && mail.messages.length === before, "and is only emailed when they ask");

  // ---------- Changing to an address that is taken meanwhile ----------
  const changeLink = async (to) => {
    await api("POST", "/api/auth/email/change", { email: to, password }, { cookie: older });
    await waitFor(() => mail.messages.some((message) => message.to === to));
    return /\/api\/auth\/email\/change\/confirm\?token=[\w%-]+/.exec(mail.messages.map((_, i) => mail.read(i)).findLast((message) => message.to === to).text)[0];
  };
  const change = await changeLink("wanted@example.com");
  await join("wanted@example.com");
  const clash = await api("GET", change);
  check(/email=taken/.test(clash.res.headers.get("location")) && (await saved("older@example.com")).emailUnverified === true, "an address taken meanwhile isn't given away, and the old one doesn't count as confirmed by it");

  // ---------- The answer to a repository request ----------
  const pending = async () => (await api("GET", "/api/admin/repo-requests", undefined, admin)).json.requests;
  const ask = async (cookie, repository) => {
    await api("POST", "/api/repos/requests", { repository }, { cookie });
    return (await pending()).find((request) => request.repository === repository).id;
  };
  const answer = (requestId, body) => api("POST", `/api/admin/repo-requests/${requestId}`, body, admin);
  const quiet = mail.messages.length;
  let told = await answer(await ask(older, "older/shop"), { approve: false, reason: "No such repository" });
  check(told.json.ok && !told.json.emailed.length && /confirmed/.test(told.json.mailProblem) && mail.messages.length === quiet, "an unconfirmed address isn't emailed, and the admin is told", told.json);
  await api("POST", "/api/auth/email-code/send", {}, { cookie: older });
  check((await type(await codeFor(mail, "older@example.com"), { cookie: older })).json.ok && (await api("GET", "/api/repos", undefined, { cookie: older })).status === 200, "the older account confirms while signed in, and stays signed in");

  let start = mail.messages.length;
  told = await answer(await ask(older, "older/shop"), { approve: false, reason: "We can't find\nthis <b>repository</b>" });
  const no = mail.read(start);
  check(told.json.emailed.join() === "Older Client" && no.to === "older@example.com" && no.header("Subject") === "Your request for older/shop" && no.text.includes("We can't find this <b>repository</b>"), "a declined request is emailed with the reason", no.text);
  const activity = (await api("GET", "/api/admin/activity", undefined, admin)).json;
  check(JSON.stringify(activity).includes("Mayfly declined the request for older/shop: We can't find"), "and in the account's activity");
  start = mail.messages.length;
  told = await answer(await ask(older, "older/shop"), { approve: true, reason: "ignored" });
  check(told.json.approved && mail.read(start).header("Subject") === "older/shop is connected to Mayfly" && !mail.read(start).text.includes("ignored"), "an approved one is emailed too", mail.read(start).text);
  mail.refuse = () => true;
  await api("PUT", "/api/admin/repo-owners", { repository: "older/shop", userId: null }, admin);
  told = await answer(await ask(older, "older/site"), { approve: true });
  check(told.json.ok && told.json.approved && /limit exceeded/.test(told.json.mailProblem), "a failed email doesn't undo the answer, and the admin is told why", told.json);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  mail.close();
  await app.stop();
  await app.clean();
  finish();
}

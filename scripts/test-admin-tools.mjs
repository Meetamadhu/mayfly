/**
 * Admin → Accounts and Hiring from end to end: the accounts download (formulas made harmless, admins only); deleted
 * accounts with who, why and a hidden email, by the admin and by the person; interviews arranged, emailed (caught by a
 * small SMTP server here), answered and cancelled.
 * Run: npm run build && node scripts/test-admin-tools.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13098. MONGODB_URI is ignored.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { check, finish, root, server, signUp, smtpCatcher } from "./lib/mayfly-server.mjs";

const mail = await smtpCatcher();
const app = server({ port: 13098, env: { SMTP_URL: `smtp://127.0.0.1:${mail.port}`, REPORT_EMAIL_FROM: "Mayfly <mayfly@example.com>", CONTACT_EMAIL_TO: "", APPLICATION_EMAIL_TO: "hr@example.com" } });
const { api, admin } = app;

try {
  await app.clean();
  const applicant = randomUUID();
  const at = new Date().toISOString();
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(
    path.join(root, "data", "site.json"),
    JSON.stringify({ applications: [{ id: applicant, jobId: "job-1", jobTitle: "Full-stack engineer", name: "Neha Kulkarni", email: "neha@example.com", phone: "", link: "", note: "", createdAt: at, status: "new" }], samples: ["jobs", "posts", "clients"] }),
  );
  await app.start();

  // ---------- Accounts ----------
  const asha = await signUp(app, "=HYPERLINK(\"x\")", "asha@example.com", mail);
  const ravi = await signUp(app, "Ravi Menon", "ravi@example.com", mail);
  check((await api("GET", "/api/admin/accounts.csv")).status === 401, "signed out, the accounts download is refused");
  check((await api("GET", "/api/admin/accounts.csv", undefined, { cookie: asha })).status === 401, "a client can't have it either");
  const csv = await fetch(`${app.base}/api/admin/accounts.csv`, { headers: admin });
  const sheet = await csv.text();
  check(csv.status === 200 && /attachment/.test(csv.headers.get("content-disposition")) && sheet.split("\r\n").length === 4, "the admin gets a row for each account", sheet);
  check(sheet.includes(`"'=HYPERLINK(""x"")"`) && sheet.includes("ravi@example.com"), "a name that looks like a formula is made harmless", sheet);
  check(!/scrypt|passwordHash/.test(sheet), "and no password comes along");

  const { users } = (await api("GET", "/api/admin/accounts", undefined, admin)).json;
  const ashaId = users.find((u) => u.email === "asha@example.com").id;
  check((await api("DELETE", `/api/admin/accounts/${ashaId}`, { reason: "Asked us to\nclose it" }, admin)).json.ok, "the admin deletes one, with a reason");
  check((await api("DELETE", "/api/auth/account", { password: "correct horse", reason: "Moved to another tool" }, { cookie: ravi })).json.ok, "and one deletes their own account");
  const { deleted } = (await api("GET", "/api/admin/deleted-accounts", undefined, admin)).json;
  check(deleted.length === 2 && deleted[0].name === "Ravi Menon" && deleted[0].by === "self" && deleted[0].reason === "Moved to another tool", "the newest is first, with who did it and why", deleted);
  check(deleted[1].by === "admin" && deleted[1].reason === "Asked us to close it" && deleted[1].email === "a•••@example.com", "an email is kept mostly hidden", deleted[1]);
  check((await api("GET", "/api/admin/deleted-accounts")).status === 401, "signed out, the list is refused");
  check((await api("GET", "/api/admin/deleted-accounts.csv")).status === 401, "and so is its download");
  const gone = await fetch(`${app.base}/api/admin/deleted-accounts.csv`, { headers: admin });
  const goneSheet = await gone.text();
  check(/attachment.*deleted-accounts/.test(gone.headers.get("content-disposition")) && goneSheet.split("\r\n").length === 4, "the admin gets a row for each one", goneSheet);
  check(goneSheet.includes("Themselves,Moved to another tool") && goneSheet.includes("Mayfly admin,Asked us to close it") && goneSheet.includes(`"'=HYPERLINK(""x"")"`), "with who did it, why, and formulas made harmless", goneSheet);
  check(!goneSheet.includes("asha@example.com") && !goneSheet.includes("ravi@example.com"), "and no full email", goneSheet);

  // ---------- Hiring ----------
  const url = `/api/site/admin/applications/${applicant}/interviews`;
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const application = (view) => view.json.site.applications[0];
  check((await api("POST", url, { round: "Round 1", at: soon })).status === 401, "signed out, an interview can't be arranged");
  check((await api("POST", url, { round: "Round 1", at: "2020-01-01T00:00:00Z" }, admin)).json.field === "at", "a time that has passed is refused");
  check((await api("POST", url, { round: " ", at: soon }, admin)).json.field === "round", "so is one without a name");
  mail.messages.length = 0;
  let view = await api("POST", url, { round: "Round 1: technical", at: soon, with: "Madhu", where: "https://meet.example.com/abc", email: true }, admin);
  check(application(view).status === "interview" && application(view).interviews.length === 1, "arranging one moves the application to Interview", view.json.error);
  check(application(view).interviews[0].emailed && !application(view).interviews[0].emailed.error && mail.messages.length === 1, "the applicant is emailed");
  const sent = mail.read(0);
  check(sent.to === "neha@example.com" && /India time/.test(sent.text) && sent.text.includes("https://meet.example.com/abc") && sent.header("Reply-To") === "hr@example.com", "with the time, the link and where to reply", sent.text);
  view = await api("POST", url, { round: "Round 2", at: soon }, admin);
  check(application(view).interviews.length === 2 && mail.messages.length === 1, "without asking, nobody is emailed");
  const [first, second] = application(view).interviews;
  check((await api("PATCH", `${url}/${first.id}`, { outcome: "brilliant" }, admin)).status === 400, "only the known outcomes are taken");
  view = await api("PATCH", `${url}/${first.id}`, { outcome: "passed" }, admin);
  check(application(view).interviews.find((i) => i.id === first.id).outcome === "passed", "how it went is kept");
  view = await api("DELETE", `${url}/${second.id}`, { email: true }, admin);
  check(application(view).interviews.length === 1 && mail.messages.length === 2 && /won't go ahead/.test(mail.read(1).text), "cancelling tells the applicant");
  check((await api("DELETE", `${url}/${randomUUID()}`, {}, admin)).status === 404, "one that isn't there is a 404");
  view = await api("PATCH", `/api/site/admin/applications/${applicant}`, { status: "offer" }, admin);
  check(application(view).status === "offer", "an offer is a status too");

  // ---------- Team notes and "Not this time" ----------
  const one = `/api/site/admin/applications/${applicant}`;
  check((await api("POST", `${one}/feedback`, { text: "x" })).status === 401, "signed out, a note can't be written");
  check((await api("POST", `${one}/feedback`, { text: "  " }, admin)).status === 400 && (await api("POST", `${one}/feedback`, { text: "a".repeat(2001) }, admin)).status === 400, "an empty or very long note is refused");
  await api("POST", `${one}/feedback`, { text: "Strong on testing.\nAsk about Kubernetes." }, admin);
  view = await api("POST", `${one}/feedback`, { text: "Second note" }, admin);
  check(application(view).feedback.map((note) => note.text).join("|") === "Strong on testing.\nAsk about Kubernetes.|Second note" && application(view).feedback[0].who, "notes are kept in order, with who wrote them", application(view).feedback);
  const note = application(view).feedback[1];
  check((await api("DELETE", `${one}/feedback/${note.id}`)).status === 401 && (await api("DELETE", `${one}/feedback/${randomUUID()}`, undefined, admin)).status === 404, "only a team member can delete one, and only one that is there");
  view = await api("DELETE", `${one}/feedback/${note.id}`, undefined, admin);
  check(application(view).feedback.length === 1, "a note can be deleted");
  mail.messages.length = 0;
  view = await api("PATCH", one, { status: "rejected" }, admin);
  check(application(view).status === "rejected" && !application(view).rejection && mail.messages.length === 0, "saying no doesn't email anyone by itself");
  mail.refuse = () => true;
  view = await api("PATCH", one, { status: "rejected", email: true, reason: "We went with someone else." }, admin);
  check(/limit exceeded/.test(application(view).rejection.error) && mail.messages.length === 0, "a failed email is said, with why", application(view).rejection);
  mail.refuse = () => false;
  view = await api("PATCH", one, { status: "rejected", email: true, reason: "We went with <b>someone</b> else." }, admin);
  check(!application(view).rejection.error && mail.messages.length === 1, "and can be tried again", application(view).rejection);
  const no = mail.read(0);
  check(no.to === "neha@example.com" && no.text.includes("We went with <b>someone</b> else.") && no.text.includes("Full-stack engineer") && no.header("Reply-To") === "hr@example.com", "the applicant reads the reason", no.text);
  check(!no.text.includes("Strong on testing"), "and never the team's notes");
  check((await api("PATCH", one, { status: "rejected", email: true }, admin)).json.code === "told" && mail.messages.length === 1, "nobody is told twice");

  const home = await (await fetch(`${app.base}/careers`)).text();
  check(!home.includes("Neha") && !home.includes("meet.example.com") && !home.includes("Strong on testing"), "nothing about applicants is on the public site");

  await app.stop();
  await app.start();
  view = await api("GET", "/api/site/admin", undefined, admin);
  check(application(view).interviews[0].outcome === "passed" && application(view).feedback.length === 1 && application(view).rejection.reason, "it is all there after a restart");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  mail.close();
  await app.stop();
  await app.clean();
  finish();
}

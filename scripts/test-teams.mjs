/**
 * Teams: a client (team owner) makes an invite link; a new person joins with a name and password and then sees the
 * owner's previews and plan, but can't see or change billing; the owner sees and removes members; invites are
 * one-time and owner-only; an account with its own repositories can't join another team.
 * Run: npm run build && node scripts/test-teams.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13034.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13034;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = randomBytes(24).toString("hex");
const ADMIN = randomBytes(32).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

function sessionCookie(userId) {
  const key = createHash("sha256").update(`mayfly-user-session:${SESSION_SECRET}`).digest();
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `mayfly_user=${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}

// Seed: Owner (a client with a repository and a preview), and Bea (has her own repository).
const now = new Date().toISOString();
const owner = { id: "user-owner", name: "Ola Owner", email: "ola@client.com", createdAt: now };
const bea = { id: "user-bea", name: "Bea", email: "bea@other.com", createdAt: now };
const env = {
  id: "env-1",
  repository: "client/web",
  prNumber: 7,
  sha: "a".repeat(40),
  branch: "feat/7",
  status: "ready",
  deploymentId: null,
  url: null,
  createdAt: now,
  updatedAt: now,
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  lastActiveAt: now,
  destroyedAt: null,
  destroyReason: null,
  error: null,
  updateGeneration: 0,
  comments: [],
  events: [],
};
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({ environments: [env], users: [owner, bea], repoOwners: { "client/web": owner.id, "bea/app": bea.id } }),
);

let log = "";
const mayfly = spawn(process.execPath, ["dist/server.js"], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(PORT),
    MONGODB_URI: " ",
    PREVIEW_RUNTIME: "process",
    PREVIEW_BASE_URL: BASE,
    DEMO_PREVIEW: "",
    PREVIEW_REPOS: "",
    MAYFLY_ADMIN_TOKEN: ADMIN,
    MAYFLY_SESSION_SECRET: SESSION_SECRET,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
mayfly.stdout.on("data", (c) => (log += c));
mayfly.stderr.on("data", (c) => (log += c));

async function api(method, url, body, cookie) {
  const res = await fetch(BASE + url, {
    method,
    headers: { origin: BASE, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, cookies: (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]) };
}

const ola = sessionCookie(owner.id);
const beaCookie = sessionCookie(bea.id);

try {
  for (let i = 0; i < 100 && !/Mayfly ready/.test(log); i += 1) {
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  const t0 = await api("GET", "/api/team", undefined, ola);
  check(t0.status === 200 && t0.json.role === "owner" && t0.json.members.length === 0, "a client starts as the owner of an empty team", t0.json);
  check((await api("GET", "/api/team")).status === 401, "visitors have no team");

  const inv = await api("POST", "/api/team/invites", { email: "Sam@Client.com" }, ola);
  check(inv.status === 201 && inv.json.link.startsWith(`${BASE}/join?token=`) && inv.json.invite.email === "sam@client.com", "the owner gets an invite link to send", inv.json);
  const token = new URL(inv.json.link).searchParams.get("token");
  check((await api("POST", "/api/team/invites", { email: "x@y.com" }, ola.replace("mayfly_user=", "mayfly_user=bad"))).status === 401, "a bad session can't invite");
  const self = await api("POST", "/api/team/invites", { email: "ola@client.com" }, ola);
  check(self.status === 400, "the owner can't invite themselves");

  const view = await api("GET", `/api/team/join/${token}`);
  check(view.status === 200 && view.json.owner.name === "Ola Owner" && view.json.email === "sam@client.com" && !view.json.hasAccount, "the invite link shows whose team it is", view.json);
  check((await api("GET", "/api/team/join/not-a-token")).status === 404, "an unknown invite link is refused");

  const weak = await api("POST", `/api/team/join/${token}`, { name: "Sam", password: "short" });
  check(weak.status === 400, "joining needs a password of 8+ characters");
  const joined = await api("POST", `/api/team/join/${token}`, { name: "Sam Lee", password: "correct horse" });
  const sam = joined.cookies.find((c) => c.startsWith("mayfly_user="));
  check(joined.status === 200 && sam, "a new person joins with a name and password and is signed in", joined.json);
  check((await api("POST", `/api/team/join/${token}`, { name: "Eve", password: "correct horse" })).status === 404, "an invite link works only once");

  const session = await api("GET", "/api/auth/session", undefined, sam);
  check(session.json.team.role === "member" && session.json.team.owner === "Ola Owner", "the member's session says whose team they're on", session.json);
  const envs = await api("GET", "/api/environments", undefined, sam);
  check(envs.json.viewer === "user" && envs.json.environments.some((e) => e.repository === "client/web"), "the member sees the team's previews", envs.json.environments);
  const plan = await api("GET", "/api/plan", undefined, sam);
  const ownerPlan = await api("GET", "/api/plan", undefined, ola);
  check(plan.json.current.id === ownerPlan.json.current.id, "the member sees the team's plan", { member: plan.json.current, owner: ownerPlan.json.current });
  const billing = await api("GET", "/api/billing", undefined, sam);
  check(billing.status === 403 && billing.json.code === "team_member", "the member can't see billing", billing.json);
  const pay = await api("POST", "/api/billing/orders", { amount: 500 }, sam);
  check(pay.status === 403, "the member can't pay");
  const change = await api("POST", "/api/plan", { plan: "sandbox" }, sam);
  check(change.status === 403, "the member can't change the plan");
  const memberInvite = await api("POST", "/api/team/invites", { email: "z@client.com" }, sam);
  check(memberInvite.status === 403, "a member can't invite people");

  const t1 = await api("GET", "/api/team", undefined, ola);
  const samRow = t1.json.members.find((m) => m.email === "sam@client.com");
  check(samRow && samRow.name === "Sam Lee" && t1.json.invites.length === 0, "the owner sees the new member and the used invite is gone", t1.json);
  const asMember = await api("GET", "/api/team", undefined, sam);
  check(asMember.json.role === "member" && asMember.json.owner.name === "Ola Owner" && asMember.json.invites.length === 0, "the member sees the team, not its invites", asMember.json);

  const pw = await api("POST", "/api/auth/password", { email: "sam@client.com", password: "correct horse" });
  check(pw.status === 200, "the member can sign in later with their password");

  // Bea has her own repository: she can't join a team with that account.
  const inv2 = await api("POST", "/api/team/invites", { email: "bea@other.com" }, ola);
  const token2 = new URL(inv2.json.link).searchParams.get("token");
  const v2 = await api("GET", `/api/team/join/${token2}`);
  check(v2.json.hasAccount === true, "the invite page knows the email already has an account");
  check((await api("POST", `/api/team/join/${token2}`, { name: "Bea", password: "correct horse" })).status === 409, "an existing email can't make a second account through an invite");
  const busy = await api("POST", `/api/team/join/${token2}`, {}, beaCookie);
  check(busy.status === 409 && busy.json.code === "busy", "an account with its own repositories can't join another team", busy.json);
  const cancel = await api("DELETE", `/api/team/invites/${inv2.json.invite.id}`, undefined, ola);
  check(cancel.status === 200 && (await api("GET", `/api/team/join/${token2}`)).status === 404, "the owner can cancel an invite");

  const admin = await fetch(`${BASE}/api/admin/accounts`, { headers: { authorization: `Bearer ${ADMIN}` } }).then((r) => r.json());
  check(admin.users.find((u) => u.email === "sam@client.com")?.teamOf === "Ola Owner", "admins see who is on whose team", admin.users);

  const removed = await api("DELETE", `/api/team/members/${samRow.id}`, undefined, ola);
  check(removed.status === 200, "the owner removes a member");
  const after = await api("GET", "/api/environments", undefined, sam);
  check(!after.json.environments.some((e) => e.repository === "client/web"), "a removed member no longer sees the team's previews", after.json.environments);
  check((await api("GET", "/api/team", undefined, sam)).json.role === "owner", "a removed member is back to their own account");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  if (mayfly.exitCode == null) {
    const exited = new Promise((resolve) => mayfly.once("exit", resolve));
    mayfly.kill("SIGTERM");
    await exited;
  }
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
console.log(`\n${passed} passed`);

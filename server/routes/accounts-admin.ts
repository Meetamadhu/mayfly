import { Router } from "express";
import { repoKey, reposOf } from "@/lib/ownership";
import { ledgerOf, moveServerLedger } from "@/lib/ledger";
import { getConfig } from "@/lib/config";
import { PLANS, DEFAULT_PLAN } from "@/lib/plans";
import { exclusive, loadState, saveState } from "@/lib/store";
import { cleanEmail, cleanName, hashPassword, issueViewAsToken, passwordProblem, upsertEmailUser, withNewSessionVersion } from "@/lib/accounts";
import { revenueOf } from "@/lib/revenue";
import { adminDashboardOf, adminNavOf, adminSearchOf } from "@/lib/admin-dashboard";
import { listBackups } from "@/lib/backup";
import { twoStepSwitchedOff } from "@/lib/two-step";
import { getOverview, sleepEnvironment } from "@/lib/lifecycle";
import { ledgerFor } from "@/lib/ledger";
import { newResetLink, withResetLink } from "@/lib/reset-links";
import { accountLogAll, logAccount } from "@/lib/account-log";
import { repoStats } from "@/lib/repo-stats";
import { accountIdOf } from "@/lib/teams";
import { razorpaySettings } from "@/lib/billing";
import { creditAlert } from "@/lib/credit-alert";
import { limitOf, limitStatus, monthLimitProblem, refreshLimitedRepos } from "@/lib/spend-limit";
import { setLedger } from "@/lib/ledger";
import { requireAdmin } from "../middleware/require-admin";
import { viewAsCookie } from "../middleware/view-as";
import { asyncHandler, sendJson, softJson } from "../lib/respond";
import { cleanReason, deletedRows } from "@/lib/deleted-accounts";
import { csvCell } from "@/lib/cost-report";
import { repositoryAllowed } from "@/lib/config";
import { emailRepoAnswer } from "../lib/repo-answer";
import { removeAccount } from "../lib/remove-account";
import { forgetPerson } from "../lib/forget-person";
import { seenNow } from "../lib/presence";
import { loadChats, waitingChats } from "@/lib/chats";

/**
 * Accounts for admins:
 *   GET /api/admin/accounts       every user with their repositories, and repositories nobody owns yet
 *   POST /api/admin/accounts      { name?, email, password? } creates an account; the person signs in with that
 *                                 email and password, or with GitHub or an email link
 *   POST /api/admin/accounts/:id/password  { password } sets a new password for that account (tell the person)
 *   DELETE /api/admin/accounts/:id/two-step  turns off a client's two-step sign-in (lost phone and recovery codes)
 *   GET /api/admin/activity       every client account's log: invites, roles, credit, plan changes (?account=id)
 *   DELETE /api/admin/accounts/:id  deletes a client (repositories freed, previews put to sleep, payments kept)
 *                                 { reason? } is kept with the name in the list of deleted accounts
 *   GET /api/admin/accounts.csv     every account as a spreadsheet
 *   GET /api/admin/deleted-accounts  accounts deleted in the last year: who, when, by whom and why
 *   GET /api/admin/deleted-accounts.csv  the same as a spreadsheet
 *   PUT /api/admin/repo-owners    { repository, userId | null } gives a repository to an account, or frees it
 */
export const accountsAdminRouter = Router();

/** The plan an account is on and the credit it has left, for the admin list. */
function ledgerSummary(state: Parameters<typeof ledgerOf>[0], id: string, owner = true) {
  const ledger = ledgerOf(state, id);
  const planId = ledger.plan?.id ?? DEFAULT_PLAN;
  const credit = ledger.billing ? Math.round((ledger.billing.credited - ledger.billing.spent) * 100) / 100 : 0;
  const alert = owner ? creditAlert(ledger, razorpaySettings().enabled) : null;
  const limit = owner ? limitStatus(state, id) : null;
  return {
    plan: PLANS[planId]?.name ?? planId,
    credit,
    ...(alert ? { creditAlert: alert.level } : {}),
    ...(owner && limitOf(ledger) ? { monthLimit: limitOf(ledger) } : {}),
    ...(limit ? { monthSpend: limit.spend, limitReached: limit.reached } : {}),
  };
}

accountsAdminRouter.get(
  "/api/admin/activity",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const account = typeof req.query.account === "string" ? req.query.account : "";
    const entries = accountLogAll(state, 1000)
      .filter((entry) => !account || entry.accountId === account)
      .slice(0, 500)
      .map((entry) => ({
        at: entry.at,
        accountId: entry.accountId,
        account: entry.accountName,
        kind: entry.kind,
        detail: entry.detail,
        by: entry.actorId ? (entry.actorName ?? "Someone") : "Mayfly",
      }));
    sendJson(res, { ok: true, entries });
  }),
);

accountsAdminRouter.get(
  "/api/admin/accounts",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const owners = state.repoOwners ?? {};
    const users = (state.users ?? []).map((user) => ({
      id: user.id,
      name: user.name,
      ...(user.email ? { email: user.email } : {}),
      ...(user.githubLogin ? { githubLogin: user.githubLogin } : {}),
      createdAt: user.createdAt,
      ...(user.lastSignInAt ? { lastSignInAt: user.lastSignInAt } : {}),
      repositories: [...reposOf(owners, user.id)].sort(),
      ...(user.suspendedAt ? { suspendedAt: user.suspendedAt } : {}),
      ...(user.twoStep ? { twoStep: true } : {}),
      ...(user.teamOwnerId ? { teamOf: state.users?.find((item) => item.id === user.teamOwnerId)?.name ?? user.teamOwnerId } : {}),
      ...ledgerSummary(state, user.id, !user.teamOwnerId),
    }));
    const known = new Set(state.environments.map((env) => repoKey(env.repository)));
    const pending = Object.entries(owners)
      .filter(([, owner]) => owner.startsWith("gh:"))
      .map(([repository, owner]) => ({ repository, githubId: Number(owner.slice(3)) }));
    const unowned = [...known].filter((repository) => !owners[repository]).sort();
    // What the server's own ledger holds (the plan, credit and payments from before accounts), for "Move to account".
    const serverBilling = state.billing;
    const server = {
      plan: PLANS[state.plan?.id ?? DEFAULT_PLAN]?.name ?? state.plan?.id ?? DEFAULT_PLAN,
      credit: serverBilling ? Math.round((serverBilling.credited - serverBilling.spent) * 100) / 100 : 0,
      payments: serverBilling?.orders.filter((order) => order.status === "paid").length ?? 0,
      chosen: Boolean(state.plan),
    };
    // Previews and this month's cost for every repository listed (owned or not).
    const stats = repoStats(state);
    const listed = new Set([...users.flatMap((user) => user.repositories), ...unowned]);
    const repos = Object.fromEntries([...listed].map((repository) => [repository, stats[repoKey(repository)] ?? { previews: 0, awakeHours: 0, monthCost: 0 }]));
    sendJson(res, { ok: true, users, pending, unowned, server, repos });
  }),
);

accountsAdminRouter.get(
  "/api/admin/accounts.csv",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const users = state.users ?? [];
    const header = ["Name", "Email", "GitHub", "Type", "Team of", "Status", "Plan", "Credit (INR)", "Repositories", "Signed up", "Last sign-in", "Came from", "Two-step sign-in"];
    const rows = users.map((user) => {
      const ledger = user.teamOwnerId ? null : ledgerSummary(state, user.id);
      return [
        user.name,
        user.email ?? "",
        user.githubLogin ?? "",
        user.teamOwnerId ? "Team member" : "Client",
        user.teamOwnerId ? (users.find((item) => item.id === user.teamOwnerId)?.name ?? "") : "",
        user.suspendedAt ? "Paused" : "Active",
        ledger?.plan ?? "",
        ledger ? ledger.credit : "",
        [...reposOf(state.repoOwners ?? {}, user.id)].sort().join(" "),
        user.createdAt.slice(0, 10),
        user.lastSignInAt?.slice(0, 10) ?? "Never",
        user.source ?? "",
        user.twoStep ? "On" : "Off",
      ];
    });
    res
      .status(200)
      .set({
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="mayfly-accounts-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      })
      // The mark at the start makes Excel read names in any script correctly.
      .send(`\ufeff${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`);
  }),
);

accountsAdminRouter.get(
  "/api/admin/deleted-accounts",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    sendJson(res, { ok: true, deleted: deletedRows(state.deletedAccounts, accountLogAll(state, 2000)) });
  }),
);

accountsAdminRouter.get(
  "/api/admin/deleted-accounts.csv",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const header = ["Name", "Email (mostly hidden)", "Type", "Plan", "Paid client", "Joined", "Deleted", "Deleted by", "Reason"];
    // Ones from before this list was kept only have a name, a date and who did it.
    const rows = deletedRows(state.deletedAccounts, accountLogAll(state, 2000)).map((row) => [
      row.name,
      row.email ?? "",
      row.kind ? (row.kind === "member" ? "Team member" : "Client") : "",
      row.plan ?? "",
      row.kind ? (row.paid ? "Yes" : "No") : "",
      row.createdAt ?? "",
      row.deletedAt,
      row.by === "self" ? "Themselves" : "Mayfly admin",
      row.reason ?? "",
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    res
      .status(200)
      .set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="mayfly-deleted-accounts-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" })
      .send(`\uFEFF${csv}\r\n`);
  }),
);

accountsAdminRouter.post(
  "/api/admin/accounts",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { name?: unknown; email?: unknown; password?: unknown };
    const password = typeof body.password === "string" && body.password ? body.password : null;
    const weak = password ? passwordProblem(password) : null;
    if (weak) {
      sendJson(res, { ok: false, code: "invalid", field: "password", error: weak }, 400);
      return;
    }
    const email = cleanEmail(body.email);
    if (!email) {
      sendJson(res, { ok: false, code: "invalid", error: "Give a valid email address." }, 400);
      return;
    }
    const name = cleanName(body.name);
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.users?.some((user) => user.email === email)) return { taken: true } as const;
      const created = upsertEmailUser(state.users, email, new Date().toISOString(), name);
      // Made by an admin: nobody has signed in to it yet.
      const user = { ...created.user, ...(password ? { passwordHash: hashPassword(password) } : {}) };
      delete user.lastSignInAt;
      state.users = created.users.map((item) => (item.id === user.id ? user : item));
      await saveState(state);
      return { taken: false, user } as const;
    });
    if (result.taken) {
      sendJson(res, { ok: false, code: "exists", error: "An account with that email already exists." }, 409);
      return;
    }
    console.log(`[accounts] an admin created account ${result.user.id}`);
    sendJson(res, { ok: true, user: { id: result.user.id, name: result.user.name, email: result.user.email, createdAt: result.user.createdAt } }, 201);
  }),
);

accountsAdminRouter.put(
  "/api/admin/repo-owners",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { repository?: unknown; userId?: unknown };
    const repository = typeof body.repository === "string" ? repoKey(body.repository) : "";
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
      sendJson(res, { ok: false, code: "invalid", error: "Give the repository as owner/name." }, 400);
      return;
    }
    const userId = body.userId === null ? null : typeof body.userId === "string" && body.userId.trim() ? body.userId.trim() : undefined;
    if (userId === undefined) {
      sendJson(res, { ok: false, code: "invalid", error: "Give a userId, or null to free the repository." }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      if (userId && !state.users?.some((user) => user.id === userId)) return "no_user" as const;
      const owners = { ...(state.repoOwners ?? {}) };
      if (userId) owners[repository] = userId;
      else delete owners[repository];
      state.repoOwners = owners;
      // Assigning by hand answers any request for it from that account.
      const asked = userId ? (state.repoRequests ?? []).find((item) => item.repository === repository && item.accountId === userId) : undefined;
      if (userId) state.repoRequests = (state.repoRequests ?? []).filter((item) => !(item.repository === repository && item.accountId === userId));
      await saveState(state);
      return { asked, users: state.users };
    });
    if (result === "no_user") {
      sendJson(res, { ok: false, code: "not_found", error: "No account with that id." }, 404);
      return;
    }
    if (result.asked) await emailRepoAnswer(result.users, result.asked, { repository, approved: true, building: repositoryAllowed(repository) });
    sendJson(res, { ok: true, repository, userId });
  }),
);

/**
 * POST /api/admin/accounts/:id/take-server  { repositories?: boolean }
 * Moves the server's own plan, credit and payments to that account (and, unless repositories is false, every
 * repository nobody owns yet). Refused when the account already has credit or payments.
 */
accountsAdminRouter.post(
  "/api/admin/accounts/:id/take-server",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[\w-]{1,64}$/.test(userId)) {
      sendJson(res, { ok: false, code: "invalid", error: "That isn't an account id." }, 400);
      return;
    }
    const repositories = (req.body as { repositories?: unknown } | undefined)?.repositories !== false;
    const result = await exclusive(async () => {
      const state = await loadState();
      // The demo preview's repository stays with the server: it is everyone's to try.
      const demo = getConfig().demo;
      const moved = moveServerLedger(state, userId, { repositories, keep: demo ? [demo.repository] : [] });
      if (moved.ok) await saveState(state);
      return moved;
    });
    if (!result.ok) {
      sendJson(res, result, result.code === "no_user" ? 404 : 409);
      return;
    }
    console.log(`[accounts] the server's plan, credit and payments moved to account ${userId}`);
    sendJson(res, result);
  }),
);

/** Set a new password for an account, for a client who forgot theirs. The admin passes it on to them. */
accountsAdminRouter.post(
  "/api/admin/accounts/:id/password",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[\w-]{1,64}$/.test(userId)) {
      sendJson(res, { ok: false, code: "invalid", error: "That isn't an account id." }, 400);
      return;
    }
    const password = (req.body as { password?: unknown } | undefined)?.password;
    const weak = passwordProblem(password);
    if (weak) {
      sendJson(res, { ok: false, code: "invalid", field: "password", error: weak }, 400);
      return;
    }
    const found = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === userId);
      if (!user) return null;
      // Whoever was signed in to this account (perhaps the reason for the new password) is signed out.
      // Setting it also lets in someone whose confirmation code never arrives: the admin knows who they are.
      const { confirmFirst: _first, ...rest } = user;
      const updated = withNewSessionVersion({ ...rest, passwordHash: hashPassword(String(password)) });
      state.users = (state.users ?? []).map((item) => (item.id === userId ? updated : item));
      logAccount(state, { accountId: accountIdOf(state.users, userId), actorId: null, kind: "password_changed", detail: `Mayfly set a new password for ${user.name}` });
      await saveState(state);
      return updated;
    });
    if (!found) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    console.log(`[accounts] an admin set a new password for account ${userId}`);
    sendJson(res, { ok: true, email: found.email ?? null });
  }),
);

/**
 * Turn off a client's two-step sign-in, for someone who lost their phone and their recovery codes. Check it is really
 * them first (a call or a message from a number you know): this leaves only their password, email or GitHub. Every
 * sign-in to the account ends, and the account's activity log records it.
 */
accountsAdminRouter.delete(
  "/api/admin/accounts/:id/two-step",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[\w-]{1,64}$/.test(userId)) {
      sendJson(res, { ok: false, code: "invalid", error: "That isn't an account id." }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === userId);
      if (!user) return "no_user" as const;
      if (!user.twoStep && !user.twoStepPending) return "off" as const;
      const { twoStep: _twoStep, twoStepPending: _pending, ...rest } = user;
      const updated = withNewSessionVersion(rest as typeof user);
      state.users = (state.users ?? []).map((item) => (item.id === userId ? updated : item));
      logAccount(state, { accountId: accountIdOf(state.users, userId), actorId: null, kind: "two_step_reset", detail: `Mayfly turned off two-step sign-in for ${user.name}` });
      await saveState(state);
      return "done" as const;
    });
    if (result === "no_user") {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    if (result === "done") console.log(`[accounts] an admin turned off two-step sign-in for account ${userId}`);
    sendJson(res, { ok: true, enabled: false });
  }),
);

/**
 * Make a one-time password reset link for an account (24 hours). The admin sends it to the client themselves, since
 * this server may have no email. A new link replaces the account's older one.
 */
accountsAdminRouter.post(
  "/api/admin/accounts/:id/reset-link",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[\w-]{1,64}$/.test(userId)) {
      sendJson(res, { ok: false, code: "invalid", error: "That isn't an account id." }, 400);
      return;
    }
    const made = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === userId);
      if (!user) return null;
      const { token, link } = newResetLink(user.id);
      state.resetLinks = withResetLink(state.resetLinks, link);
      logAccount(state, { accountId: accountIdOf(state.users, user.id), actorId: null, kind: "reset_link_made", detail: `Mayfly made a password reset link for ${user.name}` });
      await saveState(state);
      return { token, link, user };
    });
    if (!made) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    const url = `${getConfig().previewBaseUrl.replace(/\/$/, "")}/reset?token=${encodeURIComponent(made.token)}`;
    console.log(`[accounts] an admin made a password reset link for account ${userId}`);
    sendJson(res, { ok: true, link: url, expiresAt: made.link.expiresAt, name: made.user.name, email: made.user.email ?? null }, 201);
  }),
);

/**
 * View Mayfly as a client, read-only { userId } (see server/middleware/view-as.ts). Lasts 30 minutes or until
 * DELETE /api/admin/view-as. Team members are viewed as themselves, so the admin sees what that person sees.
 */
accountsAdminRouter.post(
  "/api/admin/view-as",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const userId = (req.body as { userId?: unknown } | undefined)?.userId;
    if (typeof userId !== "string" || !/^[\w-]{1,64}$/.test(userId)) {
      sendJson(res, { ok: false, code: "invalid", error: "Say whose view to open." }, 400);
      return;
    }
    const state = await loadState();
    const user = state.users?.find((item) => item.id === userId);
    if (!user) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    if (user.suspendedAt) {
      sendJson(res, { ok: false, code: "paused", error: "This account is paused, so there's nothing to view. Resume it first." }, 409);
      return;
    }
    const token = issueViewAsToken(user.id);
    if (!token) {
      sendJson(res, { ok: false, code: "not_ready", error: "MAYFLY_SESSION_SECRET isn't set on this server." }, 503);
      return;
    }
    res.set("Set-Cookie", viewAsCookie(token, 1));
    console.log(`[accounts] an admin started viewing as account ${user.id}`);
    sendJson(res, { ok: true, name: user.name, next: "/board" });
  }),
);

accountsAdminRouter.delete("/api/admin/view-as", (_req, res) => {
  res.set("Set-Cookie", viewAsCookie("", 0));
  sendJson(res, { ok: true, next: "/admin#accounts" });
});

/** Set a client's monthly spending limit { monthLimit } in whole rupees (0 turns it off). */
accountsAdminRouter.post(
  "/api/admin/accounts/:id/limit",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    const monthLimit = (req.body as { monthLimit?: unknown } | undefined)?.monthLimit;
    const problem = /^[\w-]{1,64}$/.test(userId) ? monthLimitProblem(monthLimit) : "That isn't an account id.";
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", error: problem }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === userId);
      if (!user) return null;
      if (user.teamOwnerId) return "member" as const;
      const before = limitOf(ledgerOf(state, userId));
      const amount = monthLimit as number;
      setLedger(state, userId, { monthLimit: amount > 0 ? amount : undefined });
      if (before !== amount) {
        const detail = amount === 0 ? "Mayfly turned off the monthly spending limit" : `Mayfly set the monthly spending limit to ₹${amount.toLocaleString("en-IN")}`;
        logAccount(state, { accountId: userId, actorId: null, kind: "limit_changed", detail });
      }
      await saveState(state);
      refreshLimitedRepos(state);
      return { status: limitStatus(state, userId) };
    });
    if (result === null) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    if (result === "member") {
      sendJson(res, { ok: false, code: "invalid", error: "This person is on a team. Set the limit on the team owner's account." }, 400);
      return;
    }
    sendJson(res, { ok: true, monthLimit, reached: Boolean(result.status?.reached), spend: result.status?.spend ?? null });
  }),
);

/** Revenue for the admin: money taken, credit used, active clients and top spenders. ?test=1 counts test payments too. */
accountsAdminRouter.get(
  "/api/admin/revenue",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const state = await loadState();
    sendJson(res, { ok: true, ...revenueOf(state, { includeTest: req.query.test === "1" }) });
  }),
);

/**
 * The admin dashboard. ?part=nav gives only the sidebar's counts, ?part=search what the search box looks through.
 * ?test=1 counts test payments; with no ?test= they count only while there are no live payments.
 */
accountsAdminRouter.get(
  "/api/admin/dashboard",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const [state, overview] = await Promise.all([loadState(), getOverview()]);
    const { demo, maxConcurrent } = getConfig();
    seenNow();
    const base = { chats: waitingChats(await loadChats()), slots: maxConcurrent, twoStep: Boolean(state.adminTwoStep) && !twoStepSwitchedOff() };
    // The same names /api/environments gives the admin, so links from here find the preview on the Previews page.
    const isDemo = (env: { repository: string; prNumber: number }) => Boolean(demo && env.repository.toLowerCase() === demo.repository && env.prNumber === demo.prNumber);
    if (req.query.part === "nav") {
      sendJson(res, { ok: true, ...adminNavOf(state, overview.environments, base) });
      return;
    }
    if (req.query.part === "search") {
      sendJson(res, { ok: true, items: adminSearchOf(state, overview.environments, isDemo) });
      return;
    }
    const live = revenueOf(state);
    const includeTest = req.query.test === undefined ? live.payments === 0 && live.testPayments > 0 : req.query.test === "1";
    const backups = await listBackups().catch(() => []);
    sendJson(res, {
      ok: true,
      ...adminDashboardOf(state, overview.environments, {
        ...base,
        includeTest,
        costPerHour: overview.costPerHour,
        currency: overview.currency,
        lastBackup: backups.find((item) => !item.beforeRestore)?.takenAt ?? null,
        isDemo,
      }),
    });
  }),
);

/**
 * Pause or resume a client's account { paused: boolean }. A paused account (and its team) can't sign in or start new
 * previews, and its running previews are put to sleep. Nothing is deleted; resuming puts everything back.
 */
accountsAdminRouter.post(
  "/api/admin/accounts/:id/pause",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    const paused = (req.body as { paused?: unknown } | undefined)?.paused;
    if (!/^[\w-]{1,64}$/.test(userId) || typeof paused !== "boolean") {
      sendJson(res, { ok: false, code: "invalid", error: "Send { paused: true } or { paused: false } for an account." }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === userId);
      if (!user) return null;
      if (user.teamOwnerId) return "member" as const;
      const next = { ...user };
      if (paused) next.suspendedAt = user.suspendedAt ?? new Date().toISOString();
      else delete next.suspendedAt;
      state.users = (state.users ?? []).map((item) => (item.id === userId ? next : item));
      if (Boolean(user.suspendedAt) !== paused) {
        logAccount(state, {
          accountId: userId,
          actorId: null,
          kind: paused ? "account_paused" : "account_resumed",
          detail: paused ? "Mayfly paused this account" : "Mayfly resumed this account",
        });
      }
      await saveState(state);
      const running = paused
        ? state.environments.filter((env) => (env.status === "ready" || env.status === "updating") && ledgerFor(state, env.repository) === userId).map((env) => env.id)
        : [];
      return { user: next, running };
    });
    if (result === null) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    if (result === "member") {
      sendJson(res, { ok: false, code: "invalid", error: "This person is on a team. Pause the team owner's account instead." }, 400);
      return;
    }
    let slept = 0;
    for (const id of result.running) {
      const done = await sleepEnvironment(id).catch(() => null);
      if (done?.ok) slept += 1;
    }
    console.log(`[accounts] an admin ${paused ? "paused" : "resumed"} account ${userId}${paused ? ` (${slept} previews put to sleep)` : ""}`);
    sendJson(res, { ok: true, paused, suspendedAt: result.user.suspendedAt ?? null, slept });
  }),
);

/**
 * Delete a client's account for good. They can't sign in again (they can sign up afresh as a new account). Their
 * repositories go back to the server's own plan and their running previews are put to sleep. Paid orders stay, with
 * the client's name, so revenue, receipts and GST invoices still add up. A team owner's members must be deleted
 * (or removed from the team) first.
 */
accountsAdminRouter.delete(
  "/api/admin/accounts/:id",
  requireAdmin,
  softJson("4kb"),
  asyncHandler(async (req, res) => {
    const userId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[\w-]{1,64}$/.test(userId)) {
      sendJson(res, { ok: false, code: "invalid", error: "That isn't an account id." }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const removed = removeAccount(state, userId, {
        actorId: null,
        detail: (user) => (user.teamOwnerId ? `Mayfly deleted ${user.name}'s account` : `Mayfly deleted this account (${user.name})`),
        reason: cleanReason((req.body as { reason?: unknown } | undefined)?.reason),
      });
      if (removed && !("members" in removed)) await saveState(state);
      return removed;
    });
    if (result === null) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    if ("members" in result) {
      sendJson(
        res,
        { ok: false, code: "has_team", members: result.members, error: `This client has ${result.members} team member${result.members === 1 ? "" : "s"}. Delete them first.` },
        409,
      );
      return;
    }
    let slept = 0;
    for (const id of result.running) {
      const done = await sleepEnvironment(id).catch(() => null);
      if (done?.ok) slept += 1;
    }
    await forgetPerson(userId);
    console.log(`[accounts] an admin deleted account ${userId} (${result.freed.length} repositories freed, ${slept} previews put to sleep)`);
    sendJson(res, { ok: true, name: result.user.name, freed: result.freed, slept });
  }),
);

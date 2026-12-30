import express, { Router } from "express";
import {
  DEFAULT_WARN_BELOW,
  MAX_TOP_UP,
  MIN_TOP_UP,
  PLAN_START_CREDIT,
  TOP_UPS,
  addOrder,
  createRazorpayOrder,
  creditOf,
  creditLeft,
  isCreditLow,
  markPaid,
  markRefunded,
  paidFromWebhook,
  refundFromWebhook,
  razorpaySettings,
  setWarnBelow,
  topUpProblem,
  verifyPaymentSignature,
  verifyWebhookSignature,
  warnBelowOf,
  warnBelowProblem,
  type BillingOrder,
} from "@/lib/billing";
import { getConfig } from "@/lib/config";
import { currentPlan, formatRupees, monthBill, planUsage } from "@/lib/plans";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import type { Environment } from "@/lib/types";
import { allLedgers, chosenSince, environmentsOf, ledgerOf, ledgerWithOrder, removedName, setLedger, usageOf, type LedgerId } from "@/lib/ledger";
import { asInvoiceSettings, asInvoiceTo, gstCsv, gstRows, invoiceHtml, invoiceSettingsProblem, invoiceToProblem, invoicesReady, istMonth, numberInvoices } from "@/lib/invoices";
import { receiptHtml, receiptNo } from "@/lib/receipt";
import { usageCsv, usageRows } from "@/lib/usage-export";
import { logAccount, rupees } from "@/lib/account-log";
import { requireAdmin } from "../middleware/require-admin";
import { ledgerForRequest } from "../lib/account";
import { adminExtras, billingExtras, personDetails } from "../lib/account-overview";
import { viewingAs } from "../middleware/view-as";
import { asyncHandler, sendJson } from "../lib/respond";
import { cookieFrom, USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { checkAdmin } from "@/lib/admin";
import { creditAlert } from "@/lib/credit-alert";
import { limitOf, limitStatus, monthLimitProblem, monthSpendOf, refreshLimitedRepos } from "@/lib/spend-limit";
import { accountIdOf, teamRoleOf } from "@/lib/teams";
import { confirmPromo, holdPromo, quotePromo } from "@/lib/promo-codes";
import { promoAttemptsLeft, notePromoMiss } from "../lib/promo-attempts";

/**
 * Prepaid credit through Razorpay. A signed-in user manages their own account's plan and credit. An admin without a
 * user session can see the server ledger (repositories nobody owns) but cannot start a payment. The webhook is signed by Razorpay.
 *   GET  /api/billing                credit, payments setup, recent payments, warn threshold, usage statement
 *   PATCH /api/billing               { warnBelow?, monthLimit? } low-credit warning and monthly spending limit (0 = off)
 *   POST /api/billing/orders         credit top-up { amount } or plan start { purpose:"plan", plan:"payg" }
 *   POST /api/billing/verify         Checkout's { razorpay_order_id, razorpay_payment_id, razorpay_signature }
 *   GET  /api/account/overview       the signed-in person's account details, with credit and recent payments
 *   GET  /api/admin/accounts/:id     one client's details, credit, usage, payments, team and activity (admin)
 *   GET  /api/admin/accounts/:id/usage.csv  that client's usage as a CSV file (admin)
 *   GET  /api/billing/alert          low or used-up credit to show as a banner in the app (null when fine)
 *   GET  /api/billing/receipt/:id    the receipt for a paid order, as a printable page (?download=1 saves it)
 *   POST /api/webhooks/razorpay      order.paid / payment.captured / refund.processed, signed with RAZORPAY_WEBHOOK_SECRET
 */
export const billingRouter = Router();

const json = express.json({ limit: "4kb" });
const withJson: express.RequestHandler = (req, res, next) =>
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send JSON." }, 400);
      return;
    }
    next();
  });

function isDemo(env: Environment) {
  const demo = getConfig().demo;
  return Boolean(demo && env.repository === demo.repository && env.prNumber === demo.prNumber);
}

function applyPlanFromOrder(state: State, id: LedgerId, order: BillingOrder | null | undefined) {
  if (!order || order.purpose !== "plan" || order.planId !== "payg") return false;
  setLedger(state, id, { plan: { id: "payg", since: order.paidAt ?? new Date().toISOString(), demo: false } });
  return true;
}

/** Record a paid order in the account's activity log (only for client accounts, not the server's own ledger). */
function logPaid(state: State, id: LedgerId, actorId: string | null, order: BillingOrder | null | undefined) {
  if (!id || !order) return;
  const test = order.mode === "test" ? " (test)" : "";
  const promo = order.promo && order.discount ? `, paid ${rupees(order.amount)} with promo code ${order.promo}` : "";
  logAccount(state, { accountId: id, actorId, kind: "credit_added", detail: `${rupees(creditOf(order))} credit added${promo}${test}` });
  if (order.purpose === "plan" && order.planId === "payg") {
    logAccount(state, { accountId: id, actorId, kind: "plan_changed", detail: "Plan changed to Pay as you go" });
  }
}

/** Sends a paid order's receipt page, with the seller's details from Admin and the client's from Billing. */
function sendReceipt(req: express.Request, res: express.Response, state: State, id: LedgerId, order: BillingOrder, options: { admin?: boolean } = {}) {
  const user = id ? state.users?.find((item) => item.id === id) : undefined;
  const account = id ? state.accounts?.[id] : undefined;
  const email = user?.email ?? account?.removed?.email;
  const website = (process.env.PREVIEW_BASE_URL ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const html = receiptHtml(
    order,
    { ...(state.invoiceSettings ? { settings: state.invoiceSettings } : {}), ...(website ? { website } : {}) },
    {
      name: user?.name ?? (id === null ? "Mayfly customer" : removedName(state, id)),
      ...(email ? { email } : {}),
      ...(account?.invoiceTo ? { details: account.invoiceTo } : {}),
    },
    options,
  );
  const file = `mayfly-receipt-${receiptNo(order).replace(/[^A-Za-z0-9-]+/g, "-")}.html`;
  res.status(200);
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
  res.setHeader("content-disposition", `${req.query.download === "1" ? "attachment" : "inline"}; filename="${file}"`);
  res.send(html);
}

function view(state: State, id: LedgerId, orderLimit = 40) {
  const settings = razorpaySettings();
  const ledger = ledgerOf(state, id);
  const billing = ledger.billing;
  const plan = currentPlan(ledger.plan);
  const usage = planUsage(environmentsOf(state, id), usageOf(state, id), isDemo);
  const bill = monthBill(plan, usage);
  const left = creditLeft(billing);
  return {
    ok: true,
    payments: settings.enabled
      ? { enabled: true, mode: settings.mode, keyId: settings.keyId, webhook: Boolean(settings.webhookSecret) }
      : // Why payments are off names server settings: only the admin (the server's own ledger) is told.
        { enabled: false, mode: settings.mode, ...(id === null ? { problem: settings.problem } : {}) },
    account: id === null ? "server" : "user",
    plan: plan.id,
    planDemo: ledger.plan?.demo !== false,
    planSince: chosenSince(ledger.plan),
    credit: left,
    credited: Math.round((billing?.credited ?? 0) * 100) / 100,
    spent: Math.round((billing?.spent ?? 0) * 100) / 100,
    // Like the banner: a client on a plan that uses no credit (Sandbox) is never low.
    low: isCreditLow(billing) && (id === null || plan.billed),
    warnBelow: warnBelowOf(billing),
    // The account's monthly spending limit (client accounts only; the server has its budget on Cost).
    ...(id === null ? {} : { monthLimit: limitOf(ledger), monthSpend: monthSpendOf(state, id), limitReached: Boolean(limitStatus(state, id)?.reached) }),
    topUps: TOP_UPS,
    min: MIN_TOP_UP,
    max: MAX_TOP_UP,
    planStartCredit: PLAN_START_CREDIT,
    defaultWarnBelow: DEFAULT_WARN_BELOW,
    orders: (billing?.orders ?? [])
      .filter((o) => o.status === "paid")
      .slice(0, orderLimit)
      .map((o) => ({
        id: o.id,
        amount: o.amount,
        mode: o.mode,
        purpose: o.purpose,
        planId: o.planId ?? null,
        paidAt: o.paidAt,
        paymentId: o.paymentId,
        ...(o.invoiceNo ? { invoiceNo: o.invoiceNo } : {}),
        ...(o.promo ? { promo: o.promo, credit: creditOf(o), discount: o.discount } : {}),
        ...(o.refunds?.length ? { refunded: Math.round(o.refunds.reduce((sum, r) => sum + r.amount, 0) * 100) / 100 } : {}),
      })),
    invoices: invoicesReady(state.invoiceSettings) ? { ready: true, mode: state.invoiceSettings.mode } : { ready: false },
    invoiceTo: ledger.invoiceTo ?? null,
    statement: {
      month: new Date().toISOString().slice(0, 7),
      plan: plan.id,
      planName: plan.name,
      awakeHours: Math.round(usage.standardHours * 10) / 10,
      previews: usage.previews,
      amount: bill.amount,
      projected: bill.projected,
      creditSpent: Math.round((billing?.spent ?? 0) * 100) / 100,
      note: plan.billed
        ? settings.enabled
          ? `Pay as you go: ${formatRupees(bill.amount ?? 0)} so far this month comes off prepaid credit.`
          : id === null
            ? "Pay as you go is on demo pricing until Razorpay keys are set."
            : "Payments aren't open yet, so Pay as you go is free for now. Nothing is charged."
        : plan.freeHours !== null
          ? `Sandbox: ${Math.round(usage.standardHours * 10) / 10} of ${plan.freeHours} free awake hours used this month.`
          : "Enterprise: custom rates; this statement shows awake hours only.",
    },
  };
}

/**
 * Admins only: every payment Razorpay confirmed, for the server's own credit and for every account, newest first.
 * Each says whose it was ("Server", or the account's name and email).
 */
billingRouter.get(
  "/api/admin/payments",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const names = new Map((state.users ?? []).map((user) => [user.id, user.email ? `${user.name} (${user.email})` : user.name]));
    const payments = allLedgers(state).flatMap(({ id, billing }) =>
      (billing?.orders ?? [])
        .filter((o) => o.status === "paid")
        .map((o) => ({
          id: o.id,
          amount: o.amount,
          mode: o.mode,
          purpose: o.purpose,
          planId: o.planId ?? null,
          paidAt: o.paidAt,
          paymentId: o.paymentId,
          account: id === null ? "Server" : (names.get(id) ?? removedName(state, id)),
          ...(o.invoiceNo ? { invoiceNo: o.invoiceNo } : {}),
          ...(o.promo ? { promo: o.promo, discount: o.discount } : {}),
        })),
    );
    payments.sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? ""));
    sendJson(res, { ok: true, payments: payments.slice(0, 200), invoicesReady: invoicesReady(state.invoiceSettings) });
  }),
);

billingRouter.get(
  "/api/billing",
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res, { teamAdmins: true });
    if (!who) return;
    let state = await loadState();
    // Paid live orders get their GST invoice number the first time billing is looked at after payment.
    if (invoicesReady(state.invoiceSettings) && numberInvoices(structuredClone(state)) > 0) {
      state = await exclusive(async () => {
        const current = await loadState();
        if (numberInvoices(current) > 0) await saveState(current);
        return current;
      });
    }
    sendJson(res, { ...view(state, who.id), ...(who.teamAdmin ? { teamAdmin: true } : {}) });
  }),
);

/** The Billing figures for an overview page, with the newest `orderLimit` payments. */
function overviewBilling(state: State, id: string, orderLimit: number) {
  const { topUps: _topUps, min: _min, max: _max, defaultWarnBelow: _default, ...billing } = view(state, id, Infinity);
  const orders = [...billing.orders].sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? "")).slice(0, orderLimit);
  return {
    ...billing,
    payments: { enabled: billing.payments.enabled, mode: billing.payments.mode },
    orders,
    ...billingExtras(state, id, isDemo),
  };
}

/** The signed-in person's own account. Team members get their details only: billing stays with the owner and team admins. */
billingRouter.get(
  "/api/account/overview",
  asyncHandler(async (req, res) => {
    const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    const before = await loadState();
    if (!userId || !before.users?.some((item) => item.id === userId)) {
      sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your account." }, 401);
      return;
    }
    const state = teamRoleOf(before.users, userId) === "member" ? before : await numberedState();
    const user = state.users?.find((item) => item.id === userId);
    if (!user) {
      sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to see your account." }, 401);
      return;
    }
    const person = personDetails(state, user);
    sendJson(res, {
      ok: true,
      person,
      billing: person.role === "member" ? null : overviewBilling(state, accountIdOf(state.users, user.id), 5),
    });
  }),
);

/** Admin: one client on one page. For someone on a team, the billing shown is the team's. */
billingRouter.get(
  "/api/admin/accounts/:id",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const state = await numberedState();
    const user = state.users?.find((item) => item.id === req.params.id);
    if (!user) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id. It may have been deleted." }, 404);
      return;
    }
    sendJson(res, {
      ok: true,
      person: personDetails(state, user),
      billing: overviewBilling(state, accountIdOf(state.users, user.id), Infinity),
      ...adminExtras(state, user),
    });
  }),
);

/** Admin: one client's last 31 days of usage as a CSV file. */
billingRouter.get(
  "/api/admin/accounts/:id/usage.csv",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const user = state.users?.find((item) => item.id === req.params.id);
    if (!user) {
      sendJson(res, { ok: false, code: "no_user", error: "No account with that id." }, 404);
      return;
    }
    const id = accountIdOf(state.users, user.id);
    res.status(200);
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("content-disposition", `attachment; filename="mayfly-usage-${id}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(usageCsv(usageRows(state, id)));
  }),
);

/**
 * The credit banner for whoever is looking: their account's (a team member sees their owner's, without the Add
 * credit button), or the server's own for an admin without a user session (also without Add credit). Admins also get how many client accounts
 * are low or out. Anyone else gets nothing to show, never a 401, because every app page asks.
 */
billingRouter.get(
  "/api/billing/alert",
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const paymentsOn = razorpaySettings().enabled;
    const header = (name: string): string | null => {
      const value = req.headers[name.toLowerCase()];
      return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
    };
    // An admin viewing as a client sees exactly the client's banner.
    const admin = checkAdmin({ method: req.method, header }) === null && !viewingAs(req);
    const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    const user = userId ? state.users?.find((item) => item.id === userId) : undefined;
    let account: Record<string, unknown> | null = null;
    let limit: Record<string, unknown> | null = null;
    if (user) {
      const id = accountIdOf(state.users, user.id);
      const alert = creditAlert(ledgerOf(state, id), paymentsOn);
      const role = id === user.id ? "owner" : teamRoleOf(state.users, user.id) === "admin" ? "admin" : "member";
      if (alert) {
        const owner = role === "member" ? (state.users?.find((item) => item.id === id)?.name ?? null) : null;
        account = { ...alert, canAdd: role !== "member", ...(owner ? { owner } : {}) };
      }
      const status = limitStatus(state, id);
      if (status?.reached) limit = { ...status, canChange: role === "owner" };
    } else if (admin) {
      // The server's own credit only matters while it's in use (before "Move here", or for repositories nobody owns).
      const server = ledgerOf(state, null);
      const alert = (server.billing?.credited ?? 0) > 0 ? creditAlert(server, paymentsOn) : null;
      if (alert) account = { ...alert, canAdd: false, server: true };
    }
    const clients = admin
      ? (state.users ?? []).filter((item) => !item.teamOwnerId && !item.suspendedAt && creditAlert(ledgerOf(state, item.id), paymentsOn)).length
      : 0;
    res.setHeader("cache-control", "no-store");
    sendJson(res, { ok: true, account, limit, ...(admin ? { lowClients: clients, repoRequests: (state.repoRequests ?? []).length } : {}) });
  }),
);

billingRouter.patch(
  "/api/billing",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res);
    if (!who) return;
    const body = (req.body ?? {}) as { warnBelow?: unknown; monthLimit?: unknown };
    const hasWarn = body.warnBelow !== undefined;
    const hasLimit = body.monthLimit !== undefined;
    if (!hasWarn && !hasLimit) {
      sendJson(res, { ok: false, code: "invalid", error: "Send warnBelow or monthLimit." }, 400);
      return;
    }
    const problem = (hasWarn ? warnBelowProblem(body.warnBelow) : null) ?? (hasLimit ? monthLimitProblem(body.monthLimit) : null);
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", error: problem }, 400);
      return;
    }
    if (hasLimit && who.id === null) {
      sendJson(res, { ok: false, code: "invalid", error: "The server's own spending is capped by the monthly budget on the Cost page." }, 400);
      return;
    }
    const state = await exclusive(async () => {
      const current = await loadState();
      if (hasWarn) {
        const warnBelow = body.warnBelow as number;
        const before = warnBelowOf(ledgerOf(current, who.id).billing);
        setLedger(current, who.id, { billing: setWarnBelow(ledgerOf(current, who.id).billing, warnBelow) });
        if (who.id && before !== warnBelow) {
          const detail = warnBelow === 0 ? "Low-credit warning turned off" : `Low-credit warning set to ${rupees(warnBelow)}`;
          logAccount(current, { accountId: who.id, actorId: who.userId ?? null, kind: "warning_changed", detail });
        }
      }
      if (hasLimit && who.id) {
        const monthLimit = body.monthLimit as number;
        const before = limitOf(ledgerOf(current, who.id));
        setLedger(current, who.id, { monthLimit: monthLimit > 0 ? monthLimit : undefined });
        if (before !== monthLimit) {
          const detail = monthLimit === 0 ? "Monthly spending limit turned off" : `Monthly spending limit set to ${rupees(monthLimit)}`;
          logAccount(current, { accountId: who.id, actorId: who.userId ?? null, kind: "limit_changed", detail });
        }
      }
      await saveState(current);
      refreshLimitedRepos(current);
      return current;
    });
    sendJson(res, view(state, who.id));
  }),
);

billingRouter.get(
  "/api/billing/receipt/:orderId",
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res, { teamAdmins: true });
    if (!who) return;
    const state = await loadState();
    const order = ledgerOf(state, who.id).billing?.orders.find((o) => o.id === req.params.orderId && o.status === "paid");
    if (!order) {
      sendJson(res, { ok: false, code: "not_found", error: "No paid receipt for that order." }, 404);
      return;
    }
    sendReceipt(req, res, state, who.id, order);
  }),
);

/** Admin: any client's receipt (for the Payments page). */
billingRouter.get(
  "/api/admin/receipt/:orderId",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const found = ledgerWithOrder(state, String(req.params.orderId ?? ""));
    if (!found || found.order.status !== "paid") {
      sendJson(res, { ok: false, code: "not_found", error: "No paid order with that id." }, 404);
      return;
    }
    sendReceipt(req, res, state, found.id, found.order, { admin: true });
  }),
);

/** The GST invoice for a paid order, as a printable page (?download=1 saves it as a file). */
billingRouter.get(
  "/api/billing/invoice/:orderId",
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res, { teamAdmins: true });
    if (!who) return;
    const orderId = String(req.params.orderId ?? "");
    const result = await exclusive(async () => {
      const state = await loadState();
      if (!invoicesReady(state.invoiceSettings)) return { code: "not_ready" as const };
      const order = ledgerOf(state, who.id).billing?.orders.find((o) => o.id === orderId && o.status === "paid");
      if (!order) return { code: "not_found" as const };
      if (order.mode === "live" && !order.invoiceNo && numberInvoices(state) > 0) await saveState(state);
      const numbered = ledgerOf(state, who.id).billing?.orders.find((o) => o.id === orderId) ?? order;
      const user = who.id ? state.users?.find((item) => item.id === who.id) : undefined;
      const buyer = {
        name: user?.name ?? "Mayfly customer",
        ...(user?.email ? { email: user.email } : {}),
        ...(ledgerOf(state, who.id).invoiceTo ? { details: ledgerOf(state, who.id).invoiceTo } : {}),
      };
      return { code: "ok" as const, html: invoiceHtml(numbered, state.invoiceSettings, buyer), number: numbered.invoiceNo ?? numbered.id };
    });
    if (result.code === "not_ready") {
      sendJson(res, { ok: false, code: "not_ready", error: "Invoices aren't set up yet. The Mayfly admin adds the business details first." }, 409);
      return;
    }
    if (result.code === "not_found") {
      sendJson(res, { ok: false, code: "not_found", error: "No paid order with that id." }, 404);
      return;
    }
    res.status(200);
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
    const file = `mayfly-invoice-${result.number.replace(/[^A-Za-z0-9-]+/g, "-")}.html`;
    res.setHeader("content-disposition", `${req.query.download === "1" ? "attachment" : "inline"}; filename="${file}"`);
    res.send(result.html);
  }),
);

/** The client's details printed on their invoices: legal name, GSTIN, address. Team owners only. */
billingRouter.put(
  "/api/billing/invoice-details",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res);
    if (!who) return;
    if (who.id === null) {
      sendJson(res, { ok: false, code: "invalid", error: "Sign in to a client account to set invoice details." }, 400);
      return;
    }
    const problem = invoiceToProblem(req.body);
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", field: "gstin", error: problem }, 400);
      return;
    }
    const details = asInvoiceTo(req.body);
    const state = await exclusive(async () => {
      const current = await loadState();
      const accounts = { ...(current.accounts ?? {}) };
      const ledger = { ...(accounts[who.id!] ?? {}) };
      if (details) ledger.invoiceTo = details;
      else delete ledger.invoiceTo;
      accounts[who.id!] = ledger;
      current.accounts = accounts;
      await saveState(current);
      return current;
    });
    sendJson(res, view(state, who.id));
  }),
);

billingRouter.post(
  "/api/billing/orders",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res, { teamAdmins: true });
    if (!who) return;
    // The admin session uses the server ledger. Clients pay for their own credit and plans.
    if (who.id === null) {
      sendJson(res, { ok: false, code: "client_account", error: "Add credit from a client account. The admin account doesn't take payments." }, 403);
      return;
    }
    const body = (req.body ?? {}) as { amount?: unknown; purpose?: unknown; plan?: unknown; promo?: unknown };
    const purpose = body.purpose === "plan" ? "plan" : "credit";
    const promoInput = typeof body.promo === "string" && body.promo.trim() ? body.promo : null;
    if (promoInput !== null && (purpose !== "credit" || who.id === null)) {
      sendJson(res, { ok: false, code: "invalid", error: who.id === null ? "Promo codes are for client accounts." : "Promo codes apply to credit top-ups." }, 400);
      return;
    }
    if (promoInput !== null && who.id && !promoAttemptsLeft(who.id)) {
      sendJson(res, { ok: false, code: "too_many", error: "Too many promo codes tried. Wait 15 minutes and try again." }, 429);
      return;
    }
    if (purpose === "plan" && who.teamAdmin) {
      sendJson(res, { ok: false, code: "team_member", error: "Only the team owner can change the plan. Team admins can add credit." }, 403);
      return;
    }
    const settings = razorpaySettings();
    if (!settings.enabled) {
      sendJson(res, { ok: false, code: "not_configured", error: settings.problem ?? "Payments aren't set up. Add Razorpay test keys to .env.local first." }, 503);
      return;
    }
    let amount: number;
    let promo: { code: string; off: number; credit: number } | null = null;
    let planId: "payg" | undefined;
    let description: string;
    let notes: Record<string, string>;

    if (purpose === "plan") {
      if (body.plan !== "payg") {
        sendJson(res, { ok: false, code: "invalid", error: "Only Pay as you go can be started with a payment. Sandbox is free; Enterprise is custom." }, 400);
        return;
      }
      amount = PLAN_START_CREDIT;
      planId = "payg";
      description = `Pay as you go · ₹${PLAN_START_CREDIT.toLocaleString("en-IN")} starting credit`;
      notes = { purpose: "Mayfly plan:payg", plan: "payg" };
    } else {
      const problem = topUpProblem(body.amount);
      if (problem) {
        sendJson(res, { ok: false, code: "invalid", error: problem }, 400);
        return;
      }
      amount = body.amount as number;
      description = `₹${amount.toLocaleString("en-IN")} prepaid credit`;
      notes = { purpose: "Mayfly prepaid credit" };
      if (promoInput !== null && who.id) {
        // The price comes from the stored code, never from the browser.
        const quote = quotePromo(await loadState(), who.id, promoInput, amount);
        if (!quote.ok || quote.kind !== "percent") {
          if (!quote.ok) notePromoMiss(who.id);
          sendJson(res, { ok: false, code: "promo", error: quote.ok ? "That code gives free credit. Use Apply on its own, without paying." : quote.error }, 400);
          return;
        }
        promo = { code: quote.code, off: quote.off, credit: quote.credit };
        amount = quote.pay;
        description = `₹${quote.credit.toLocaleString("en-IN")} prepaid credit, ${quote.percent}% off (${quote.code})`;
        notes = { purpose: "Mayfly prepaid credit", promo: quote.code, credit: String(quote.credit) };
      }
    }

    let order: { id: string };
    try {
      order = await createRazorpayOrder(settings, amount, notes);
    } catch (error) {
      sendJson(res, { ok: false, code: "payment_provider", error: error instanceof Error ? error.message : "Razorpay couldn't be reached." }, 502);
      return;
    }
    const saved = await exclusive(async () => {
      const state = await loadState();
      if (promo && who.id) {
        // Checked again under the lock, so two checkouts can't both take a code's last use.
        const again = quotePromo(state, who.id, promo.code, promo.credit);
        if (!again.ok || again.kind !== "percent" || again.pay !== amount) return again.ok ? "That promo code changed. Apply it again." : again.error;
        holdPromo(state, who.id, promo.code, order.id, promo.off);
      }
      const record: BillingOrder = {
        id: order.id,
        amount,
        status: "created",
        mode: settings.mode,
        purpose,
        createdAt: new Date().toISOString(),
        ...(planId ? { planId } : {}),
        ...(promo ? { credit: promo.credit, promo: promo.code, discount: promo.off } : {}),
      };
      setLedger(state, who.id, { billing: addOrder(ledgerOf(state, who.id).billing, record) });
      await saveState(state);
      return null;
    });
    if (saved) {
      // Razorpay's order was made but is never shown to the client, so it can't be paid.
      sendJson(res, { ok: false, code: "promo", error: saved }, 409);
      return;
    }
    sendJson(res, {
      ok: true,
      checkout: {
        key: settings.keyId,
        orderId: order.id,
        amount: amount * 100,
        currency: "INR",
        name: "Mayfly",
        description,
      },
      mode: settings.mode,
      purpose,
      planId: planId ?? null,
      ...(promo ? { promo: { code: promo.code, off: promo.off, credit: promo.credit, pay: amount } } : {}),
    });
  }),
);

billingRouter.post(
  "/api/billing/verify",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res, { teamAdmins: true });
    if (!who) return;
    const settings = razorpaySettings();
    if (!settings.enabled) {
      sendJson(res, { ok: false, code: "not_configured", error: "Payments aren't set up." }, 503);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const orderId = body.razorpay_order_id;
    const paymentId = body.razorpay_payment_id;
    const signature = body.razorpay_signature;
    if (typeof orderId !== "string" || typeof paymentId !== "string" || typeof signature !== "string" || !/^pay_[A-Za-z0-9]{6,40}$/.test(paymentId)) {
      sendJson(res, { ok: false, code: "invalid", error: "That payment response is incomplete." }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      const billing = ledgerOf(state, who.id).billing;
      const order = billing?.orders.find((o) => o.id === orderId);
      if (!order) return { status: 404, body: { ok: false, code: "not_found", error: "Mayfly didn't start that payment." } };
      if (!verifyPaymentSignature(order.id, paymentId, signature, settings.keySecret)) {
        return { status: 400, body: { ok: false, code: "bad_signature", error: "The payment couldn't be confirmed, so no credit was added." } };
      }
      const paid = markPaid(billing, order.id, paymentId);
      if (paid.credited) {
        setLedger(state, who.id, { billing: paid.billing });
        applyPlanFromOrder(state, who.id, paid.order);
        if (who.id && paid.order?.promo) confirmPromo(state, who.id, paid.order.promo, paid.order.id, paid.order.discount ?? 0);
        logPaid(state, who.id, who.userId ?? null, paid.order);
        await saveState(state);
      }
      return {
        status: 200,
        body: {
          ...view(state, who.id),
          added: paid.credited ? creditOf(order) : 0,
          ...(paid.credited && order.promo ? { paid: order.amount, promo: order.promo } : {}),
          planChanged: Boolean(paid.credited && order.purpose === "plan"),
          // For GA4's purchase event: rupees actually paid. Also sent when the Razorpay webhook got here first.
          // Test-mode payments are simulated, so they never count as revenue.
          ...(settings.mode === "live" ? { purchase: { transactionId: order.id, value: order.amount } } : {}),
        },
      };
    });
    sendJson(res, result.body, result.status);
  }),
);

billingRouter.post(
  "/api/webhooks/razorpay",
  express.raw({ type: "*/*", limit: "1mb" }),
  asyncHandler(async (req, res) => {
    const settings = razorpaySettings();
    if (!settings.enabled || !settings.webhookSecret) {
      sendJson(res, { ok: false, error: "Razorpay webhooks aren't set up (RAZORPAY_WEBHOOK_SECRET)." }, 503);
      return;
    }
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    const header = typeof req.headers["x-razorpay-signature"] === "string" ? req.headers["x-razorpay-signature"] : null;
    if (!verifyWebhookSignature(raw, header, settings.webhookSecret)) {
      sendJson(res, { ok: false, error: "Invalid webhook signature." }, 401);
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      sendJson(res, { ok: false, error: "Webhook body was not JSON." }, 400);
      return;
    }
    const refund = refundFromWebhook(payload);
    if (refund) {
      // A refund made in the Razorpay dashboard takes back the credit that payment bought.
      const outcome = await exclusive(async () => {
        const state = await loadState();
        for (const { id, billing } of allLedgers(state)) {
          const result = markRefunded(billing, refund);
          if (!result.known) continue;
          if (result.changed) {
            setLedger(state, id, { billing: result.billing });
            if (id) {
              const test = result.order?.mode === "test" ? " (test)" : "";
              logAccount(state, {
                accountId: id,
                actorId: null,
                kind: "credit_refunded",
                detail: `${rupees(refund.amount)} refunded, ${rupees(result.credit)} credit taken back${test}`,
              });
            }
            await saveState(state);
          }
          return result;
        }
        return null;
      });
      sendJson(res, { ok: true, refunded: Boolean(outcome?.changed), known: Boolean(outcome) });
      return;
    }
    const paid = paidFromWebhook(payload);
    if (!paid) {
      sendJson(res, { ok: true, ignored: true });
      return;
    }
    const outcome = await exclusive(async () => {
      const state = await loadState();
      // The order is kept by the account (or the server) that started it.
      const found = ledgerWithOrder(state, paid.orderId);
      const id = found ? found.id : null;
      const result = markPaid(ledgerOf(state, id).billing, paid.orderId, paid.paymentId);
      if (result.credited) {
        setLedger(state, id, { billing: result.billing });
        applyPlanFromOrder(state, id, result.order);
        if (id && result.order?.promo) confirmPromo(state, id, result.order.promo, result.order.id, result.order.discount ?? 0);
        logPaid(state, id, null, result.order);
        await saveState(state);
      }
      return result;
    });
    sendJson(res, { ok: true, credited: outcome.credited, known: outcome.known });
  }),
);

/** Admin: the business details printed on GST invoices (seller name, address, GSTIN, SAC, numbering). */
billingRouter.get(
  "/api/admin/invoice-settings",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    sendJson(res, { ok: true, settings: state.invoiceSettings ?? null, ready: invoicesReady(state.invoiceSettings), counters: state.invoiceCounters ?? {} });
  }),
);

billingRouter.put(
  "/api/admin/invoice-settings",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const problem = invoiceSettingsProblem(req.body);
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", error: problem }, 400);
      return;
    }
    const settings = asInvoiceSettings(req.body);
    const state = await exclusive(async () => {
      const current = await loadState();
      current.invoiceSettings = settings;
      await saveState(current);
      return current;
    });
    sendJson(res, { ok: true, settings: state.invoiceSettings ?? null, ready: invoicesReady(state.invoiceSettings), counters: state.invoiceCounters ?? {} });
  }),
);

/** The last 31 days of usage per day and repository, as a CSV file (owner and team admins). */
billingRouter.get(
  "/api/billing/usage.csv",
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res, { teamAdmins: true });
    if (!who) return;
    const rows = usageRows(await loadState(), who.id);
    res.status(200);
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("content-disposition", `attachment; filename="mayfly-usage-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(usageCsv(rows));
  }),
);

/** Numbers any new live payments, saving only when something changed. */
async function numberedState(): Promise<State> {
  const state = await loadState();
  if (!invoicesReady(state.invoiceSettings) || numberInvoices(structuredClone(state)) === 0) return state;
  return exclusive(async () => {
    const current = await loadState();
    if (numberInvoices(current) > 0) await saveState(current);
    return current;
  });
}

/** Admin: one month's invoices for the GST return, as JSON or (?format=csv) a spreadsheet file. */
billingRouter.get(
  "/api/admin/gst-summary",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const month = typeof req.query.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : istMonth(new Date().toISOString());
    const state = await numberedState();
    if (!invoicesReady(state.invoiceSettings)) {
      sendJson(res, { ok: false, code: "not_ready", error: "Save your business details under GST invoices first." }, 409);
      return;
    }
    const rows = gstRows(state, month);
    if (req.query.format === "csv") {
      res.status(200);
      res.setHeader("content-type", "text/csv; charset=utf-8");
      res.setHeader("cache-control", "private, no-store");
      res.setHeader("content-disposition", `attachment; filename="mayfly-gst-${month}.csv"`);
      res.send(gstCsv(rows));
      return;
    }
    const sum = (key: "taxable" | "cgst" | "sgst" | "igst" | "total") => Math.round(rows.reduce((total, row) => total + row[key], 0) * 100) / 100;
    sendJson(res, {
      ok: true,
      month,
      invoices: rows,
      totals: { count: rows.length, taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"), total: sum("total") },
    });
  }),
);

/** Admin: any client's invoice (for the Payments page). */
billingRouter.get(
  "/api/admin/invoice/:orderId",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const state = await numberedState();
    if (!invoicesReady(state.invoiceSettings)) {
      sendJson(res, { ok: false, code: "not_ready", error: "Save your business details under GST invoices first." }, 409);
      return;
    }
    const found = ledgerWithOrder(state, String(req.params.orderId ?? ""));
    if (!found || found.order.status !== "paid") {
      sendJson(res, { ok: false, code: "not_found", error: "No paid order with that id." }, 404);
      return;
    }
    const user = found.id ? state.users?.find((item) => item.id === found.id) : undefined;
    const details = found.id ? state.accounts?.[found.id]?.invoiceTo : undefined;
    const html = invoiceHtml(found.order, state.invoiceSettings, {
      name: user?.name ?? (found.id === null ? "Mayfly customer" : removedName(state, found.id)),
      ...(user?.email ? { email: user.email } : found.id && state.accounts?.[found.id]?.removed?.email ? { email: state.accounts[found.id].removed!.email } : {}),
      ...(details ? { details } : {}),
    });
    res.status(200);
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
    res.send(html);
  }),
);

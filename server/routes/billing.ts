import express, { Router } from "express";
import {
  DEFAULT_WARN_BELOW,
  MAX_TOP_UP,
  MIN_TOP_UP,
  PLAN_START_CREDIT,
  TOP_UPS,
  addOrder,
  createRazorpayOrder,
  creditLeft,
  isCreditLow,
  markPaid,
  paidFromWebhook,
  razorpaySettings,
  receiptText,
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
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * Prepaid credit through Razorpay (admins only, except the webhook, which Razorpay signs).
 *   GET  /api/billing                credit, payments setup, recent payments, warn threshold, usage statement
 *   PATCH /api/billing               { warnBelow } low-credit warning amount (0 = off)
 *   POST /api/billing/orders         credit top-up { amount } or plan start { purpose:"plan", plan:"payg" }
 *   POST /api/billing/verify         Checkout's { razorpay_order_id, razorpay_payment_id, razorpay_signature }
 *   GET  /api/billing/receipt/:id    plain-text receipt for a paid order
 *   POST /api/webhooks/razorpay      order.paid / payment.captured, signed with RAZORPAY_WEBHOOK_SECRET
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

function applyPlanFromOrder(state: State, order: BillingOrder | null | undefined) {
  if (!order || order.purpose !== "plan" || order.planId !== "payg") return false;
  state.plan = { id: "payg", since: order.paidAt ?? new Date().toISOString(), demo: false };
  return true;
}

function view(state: State) {
  const settings = razorpaySettings();
  const billing = state.billing;
  const plan = currentPlan(state.plan);
  const usage = planUsage(state.environments, state.usage, isDemo);
  const bill = monthBill(plan, usage);
  const left = creditLeft(billing);
  return {
    ok: true,
    payments: settings.enabled
      ? { enabled: true, mode: settings.mode, keyId: settings.keyId, webhook: Boolean(settings.webhookSecret) }
      : { enabled: false, mode: settings.mode, problem: settings.problem },
    plan: plan.id,
    planDemo: state.plan?.demo !== false,
    planSince: state.plan?.since ?? null,
    credit: left,
    credited: Math.round((billing?.credited ?? 0) * 100) / 100,
    spent: Math.round((billing?.spent ?? 0) * 100) / 100,
    low: isCreditLow(billing),
    warnBelow: warnBelowOf(billing),
    topUps: TOP_UPS,
    min: MIN_TOP_UP,
    max: MAX_TOP_UP,
    planStartCredit: PLAN_START_CREDIT,
    defaultWarnBelow: DEFAULT_WARN_BELOW,
    orders: (billing?.orders ?? [])
      .filter((o) => o.status === "paid")
      .slice(0, 40)
      .map((o) => ({
        id: o.id,
        amount: o.amount,
        mode: o.mode,
        purpose: o.purpose,
        planId: o.planId ?? null,
        paidAt: o.paidAt,
        paymentId: o.paymentId,
        receipt: receiptText(o, left),
      })),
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
          : "Pay as you go is on demo pricing until Razorpay keys are set."
        : plan.freeHours !== null
          ? `Sandbox: ${Math.round(usage.standardHours * 10) / 10} of ${plan.freeHours} free awake hours used this month.`
          : "Enterprise: custom rates; this statement shows awake hours only.",
    },
  };
}

billingRouter.get(
  "/api/billing",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    sendJson(res, view(await loadState()));
  }),
);

billingRouter.patch(
  "/api/billing",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const warnBelow = (req.body as { warnBelow?: unknown } | undefined)?.warnBelow;
    const problem = warnBelowProblem(warnBelow);
    if (problem) {
      sendJson(res, { ok: false, code: "invalid", error: problem }, 400);
      return;
    }
    const state = await exclusive(async () => {
      const current = await loadState();
      current.billing = setWarnBelow(current.billing, warnBelow as number);
      await saveState(current);
      return current;
    });
    sendJson(res, view(state));
  }),
);

billingRouter.get(
  "/api/billing/receipt/:orderId",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const orderId = req.params.orderId;
    const state = await loadState();
    const order = state.billing?.orders.find((o) => o.id === orderId && o.status === "paid");
    if (!order) {
      sendJson(res, { ok: false, code: "not_found", error: "No paid receipt for that order." }, 404);
      return;
    }
    const text = receiptText(order, creditLeft(state.billing));
    res.status(200);
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.setHeader("content-disposition", `attachment; filename="mayfly-receipt-${order.paymentId ?? order.id}.txt"`);
    res.send(text);
  }),
);

billingRouter.post(
  "/api/billing/orders",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const settings = razorpaySettings();
    if (!settings.enabled) {
      sendJson(res, { ok: false, code: "not_configured", error: settings.problem ?? "Payments aren't set up. Add Razorpay test keys to .env.local first." }, 503);
      return;
    }
    const body = (req.body ?? {}) as { amount?: unknown; purpose?: unknown; plan?: unknown };
    const purpose = body.purpose === "plan" ? "plan" : "credit";
    let amount: number;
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
    }

    let order: { id: string };
    try {
      order = await createRazorpayOrder(settings, amount, notes);
    } catch (error) {
      sendJson(res, { ok: false, code: "payment_provider", error: error instanceof Error ? error.message : "Razorpay couldn't be reached." }, 502);
      return;
    }
    await exclusive(async () => {
      const state = await loadState();
      const record: BillingOrder = {
        id: order.id,
        amount,
        status: "created",
        mode: settings.mode,
        purpose,
        createdAt: new Date().toISOString(),
        ...(planId ? { planId } : {}),
      };
      state.billing = addOrder(state.billing, record);
      await saveState(state);
    });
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
    });
  }),
);

billingRouter.post(
  "/api/billing/verify",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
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
      const order = state.billing?.orders.find((o) => o.id === orderId);
      if (!order) return { status: 404, body: { ok: false, code: "not_found", error: "Mayfly didn't start that payment." } };
      if (!verifyPaymentSignature(order.id, paymentId, signature, settings.keySecret)) {
        return { status: 400, body: { ok: false, code: "bad_signature", error: "The payment couldn't be confirmed, so no credit was added." } };
      }
      const paid = markPaid(state.billing, order.id, paymentId);
      if (paid.credited) {
        state.billing = paid.billing;
        applyPlanFromOrder(state, paid.order);
        await saveState(state);
      }
      return {
        status: 200,
        body: {
          ...view(state),
          added: paid.credited ? order.amount : 0,
          planChanged: Boolean(paid.credited && order.purpose === "plan"),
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
    const paid = paidFromWebhook(payload);
    if (!paid) {
      sendJson(res, { ok: true, ignored: true });
      return;
    }
    const outcome = await exclusive(async () => {
      const state = await loadState();
      const result = markPaid(state.billing, paid.orderId, paid.paymentId);
      if (result.credited) {
        state.billing = result.billing;
        applyPlanFromOrder(state, result.order);
        await saveState(state);
      }
      return result;
    });
    sendJson(res, { ok: true, credited: outcome.credited, known: outcome.known });
  }),
);

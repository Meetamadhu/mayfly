import express, { Router } from "express";
import { PLAN_START_CREDIT, razorpaySettings } from "@/lib/billing";
import { getConfig } from "@/lib/config";
import { DEFAULT_PLAN, HOURLY_RATES, PLAN_IDS, PLANS, currentPlan, isPlanId, monthBill, planUsage } from "@/lib/plans";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import type { Environment } from "@/lib/types";
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * The plan (demo pricing unless Razorpay is set up for Pay as you go).
 *   GET  /api/plan   anyone: the plans, the current one and what's in use against it
 *   POST /api/plan   admins: { plan } — Sandbox/Enterprise switch for free; Pay as you go needs a Razorpay payment when keys are set
 */
export const planRouter = Router();

const json = express.json({ limit: "4kb" });

function isDemo(env: Environment) {
  const demo = getConfig().demo;
  return Boolean(demo && env.repository === demo.repository && env.prNumber === demo.prNumber);
}

function overview(state: State) {
  const plan = currentPlan(state.plan);
  const usage = planUsage(state.environments, state.usage, isDemo);
  const payments = razorpaySettings();
  return {
    ok: true,
    demo: state.plan?.demo !== false,
    currency: "INR",
    current: {
      id: plan.id,
      since: state.plan?.since ?? null,
      chosen: Boolean(state.plan),
      demo: state.plan?.demo !== false,
    },
    defaultPlan: DEFAULT_PLAN,
    plans: PLAN_IDS.map((id) => PLANS[id]),
    rates: HOURLY_RATES,
    usage,
    bill: monthBill(plan, usage),
    payments: payments.enabled
      ? { enabled: true, mode: payments.mode, planStartCredit: PLAN_START_CREDIT }
      : { enabled: false, mode: payments.mode, problem: payments.problem, planStartCredit: PLAN_START_CREDIT },
  };
}

planRouter.get(
  "/api/plan",
  asyncHandler(async (_req, res) => {
    sendJson(res, overview(await loadState()));
  }),
);

planRouter.post(
  "/api/plan",
  requireAdmin,
  (req, res, next) =>
    json(req, res, (err?: unknown) => {
      if (err) {
        sendJson(res, { ok: false, code: "invalid", error: "Send the plan as JSON, like {\"plan\":\"payg\"}." }, 400);
        return;
      }
      next();
    }),
  asyncHandler(async (req, res) => {
    const wanted = (req.body as { plan?: unknown } | undefined)?.plan;
    if (!isPlanId(wanted)) {
      sendJson(res, { ok: false, code: "invalid", error: "Pick one of the plans: sandbox, payg or enterprise." }, 400);
      return;
    }
    const payments = razorpaySettings();
    // Pay as you go with payments set up: must go through Razorpay (starting credit + paid plan).
    if (wanted === "payg" && payments.enabled) {
      const state = await loadState();
      if (currentPlan(state.plan).id === "payg" && state.plan && state.plan.demo === false) {
        sendJson(res, overview(state));
        return;
      }
      sendJson(
        res,
        {
          ok: false,
          code: "payment_required",
          error: `Start Pay as you go with a ₹${PLAN_START_CREDIT.toLocaleString("en-IN")} payment through Razorpay. That adds the same amount as prepaid credit.`,
          amount: PLAN_START_CREDIT,
          plan: "payg",
        },
        402,
      );
      return;
    }
    const state = await exclusive(async () => {
      const current = await loadState();
      if (currentPlan(current.plan).id !== wanted || !current.plan) {
        current.plan = { id: wanted, since: new Date().toISOString(), demo: true };
        await saveState(current);
      }
      return current;
    });
    sendJson(res, overview(state));
  }),
);

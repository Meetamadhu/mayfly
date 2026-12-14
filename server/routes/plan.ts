import express, { Router } from "express";
import { PLAN_START_CREDIT, razorpaySettings } from "@/lib/billing";
import { getConfig } from "@/lib/config";
import { DEFAULT_PLAN, HOURLY_RATES, PLAN_IDS, PLANS, currentPlan, isPlanId, monthBill, planUsage } from "@/lib/plans";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import type { Environment } from "@/lib/types";
import { cookieFrom, USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { chosenSince, environmentsOf, ledgerOf, setLedger, usageOf, type LedgerId } from "@/lib/ledger";
import { logAccount } from "@/lib/account-log";
import { isAdminRequest, ledgerForRequest } from "../lib/account";
import { accountIdOf } from "@/lib/teams";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * The plan (demo pricing unless Razorpay is set up for Pay as you go).
 *   GET  /api/plan   anyone: the plans, the current one and what's in use against it (a signed-in user's own account,
 *                    otherwise the server's)
 *   POST /api/plan   { plan } — a signed-in user for their account, an admin for the server's. Sandbox switches for free;
 *                    Pay as you go needs a Razorpay payment when keys are set; Enterprise is set by an admin only.
 */
export const planRouter = Router();

const json = express.json({ limit: "4kb" });

function isDemo(env: Environment) {
  const demo = getConfig().demo;
  return Boolean(demo && env.repository === demo.repository && env.prNumber === demo.prNumber);
}

/** `admin`: only the Mayfly admin is told why payments are off (it names server settings); everyone else just sees they're off. */
function overview(state: State, id: LedgerId, admin = false) {
  const stored = ledgerOf(state, id).plan;
  const plan = currentPlan(stored);
  const usage = planUsage(environmentsOf(state, id), usageOf(state, id), isDemo);
  const payments = razorpaySettings();
  return {
    ok: true,
    account: id === null ? "server" : "user",
    demo: stored?.demo !== false,
    currency: "INR",
    current: {
      id: plan.id,
      since: chosenSince(stored),
      chosen: chosenSince(stored) !== null,
      demo: stored?.demo !== false,
    },
    defaultPlan: DEFAULT_PLAN,
    plans: PLAN_IDS.map((id) => PLANS[id]),
    rates: HOURLY_RATES,
    usage,
    bill: monthBill(plan, usage),
    payments: payments.enabled
      ? { enabled: true, mode: payments.mode, planStartCredit: PLAN_START_CREDIT }
      : { enabled: false, mode: payments.mode, ...(admin ? { problem: payments.problem } : {}), planStartCredit: PLAN_START_CREDIT },
  };
}

planRouter.get(
  "/api/plan",
  asyncHandler(async (req, res) => {
    const state = await loadState();
    const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    // A team member sees their team's plan (the owner's account).
    const id = userId && state.users?.some((user) => user.id === userId) ? accountIdOf(state.users, userId) : null;
    sendJson(res, overview(state, id, id === null && isAdminRequest(req)));
  }),
);

planRouter.post(
  "/api/plan",
  (req, res, next) =>
    json(req, res, (err?: unknown) => {
      if (err) {
        sendJson(res, { ok: false, code: "invalid", error: "Send the plan as JSON, like {\"plan\":\"payg\"}." }, 400);
        return;
      }
      next();
    }),
  asyncHandler(async (req, res) => {
    const who = await ledgerForRequest(req, res);
    if (!who) return;
    const wanted = (req.body as { plan?: unknown } | undefined)?.plan;
    if (!isPlanId(wanted)) {
      sendJson(res, { ok: false, code: "invalid", error: "Pick one of the plans: sandbox, payg or enterprise." }, 400);
      return;
    }
    if (wanted === "enterprise" && who.id !== null) {
      sendJson(res, { ok: false, code: "contact_us", error: "Enterprise is set up with you by the Mayfly team. Write to us on the Contact us page." }, 403);
      return;
    }
    const payments = razorpaySettings();
    // Pay as you go with payments set up: must go through Razorpay (starting credit + paid plan).
    if (wanted === "payg" && payments.enabled) {
      const state = await loadState();
      const stored = ledgerOf(state, who.id).plan;
      if (currentPlan(stored).id === "payg" && stored && stored.demo === false) {
        sendJson(res, overview(state, who.id, who.id === null && who.admin));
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
      const stored = ledgerOf(current, who.id).plan;
      if (currentPlan(stored).id !== wanted || !stored) {
        setLedger(current, who.id, { plan: { id: wanted, since: new Date().toISOString(), demo: true } });
        if (who.id) logAccount(current, { accountId: who.id, actorId: who.userId ?? null, kind: "plan_changed", detail: `Plan changed to ${PLANS[wanted].name}` });
        await saveState(current);
      }
      return current;
    });
    sendJson(res, overview(state, who.id, who.id === null && who.admin));
  }),
);

import express, { Router, type Request, type Response } from "express";
import { addFreeCredit, topUpProblem } from "@/lib/billing";
import { ledgerOf, setLedger } from "@/lib/ledger";
import { logAccount, rupees } from "@/lib/account-log";
import { heldCount, newPromoCode, normalizeCode, promoSummary, quotePromo, redeemCredit, usedCount } from "@/lib/promo-codes";
import { exclusive, loadState, saveState } from "@/lib/store";
import { requireAdmin } from "../middleware/require-admin";
import { ledgerForRequest } from "../lib/account";
import { notePromoMiss, promoAttemptsLeft } from "../lib/promo-attempts";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * Promo codes (see src/lib/promo-codes.ts). A discount code is used by sending `promo` with POST /api/billing/orders.
 *   POST   /api/billing/promo               { code, amount? } what the code gives this account (nothing is used up)
 *   POST   /api/billing/promo/redeem        { code } add a free-credit code's credit to the account
 *   GET    /api/admin/promo-codes           every code with its uses
 *   POST   /api/admin/promo-codes           { code, kind: "percent"|"credit", value, expires?: "YYYY-MM-DD", maxUses?, note? }
 *   PATCH  /api/admin/promo-codes/:code     { off: boolean } turn a code off or on again
 *   DELETE /api/admin/promo-codes/:code     delete a code nobody has used yet
 * Clients: the owner and team admins (the people who add credit). Not the server's own ledger.
 */
export const promoCodesRouter = Router();

const json = express.json({ limit: "4kb" });
function withJson(req: Request, res: Response, next: () => void) {
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send JSON." }, 400);
      return;
    }
    next();
  });
}

/** The client account asking, or undefined after sending the refusal. */
async function clientFor(req: Request, res: Response): Promise<{ accountId: string; userId: string | null } | undefined> {
  const who = await ledgerForRequest(req, res, { teamAdmins: true });
  if (!who) return undefined;
  if (who.id === null) {
    sendJson(res, { ok: false, code: "invalid", error: "Promo codes are for client accounts. Sign in as a client to use one." }, 400);
    return undefined;
  }
  if (!promoAttemptsLeft(who.id)) {
    sendJson(res, { ok: false, code: "too_many", error: "Too many promo codes tried. Wait 15 minutes and try again." }, 429);
    return undefined;
  }
  return { accountId: who.id, userId: who.userId ?? null };
}

promoCodesRouter.post(
  "/api/billing/promo",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await clientFor(req, res);
    if (!who) return;
    const body = (req.body ?? {}) as { code?: unknown; amount?: unknown };
    const amount = body.amount === undefined || body.amount === null ? null : body.amount;
    if (amount !== null) {
      const problem = topUpProblem(amount);
      if (problem) {
        sendJson(res, { ok: false, code: "invalid", error: problem }, 400);
        return;
      }
    }
    const quote = quotePromo(await loadState(), who.accountId, body.code, amount as number | null);
    if (!quote.ok) {
      notePromoMiss(who.accountId);
      sendJson(res, { ok: false, code: "promo", error: quote.error }, 400);
      return;
    }
    sendJson(res, { ...quote });
  }),
);

promoCodesRouter.post(
  "/api/billing/promo/redeem",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await clientFor(req, res);
    if (!who) return;
    const code = (req.body ?? {}).code;
    const result = await exclusive(async () => {
      const state = await loadState();
      const quote = quotePromo(state, who.accountId, code, null);
      if (!quote.ok) return { error: quote.error };
      if (quote.kind !== "credit") return { error: "That code is a discount. Enter it at checkout when you add credit.", wrongKind: true };
      redeemCredit(state, who.accountId, quote.code);
      setLedger(state, who.accountId, { billing: addFreeCredit(ledgerOf(state, who.accountId).billing, quote.credit) });
      logAccount(state, { accountId: who.accountId, actorId: who.userId, kind: "promo_used", detail: `${rupees(quote.credit)} free credit from promo code ${quote.code}` });
      await saveState(state);
      return { credit: quote.credit, code: quote.code };
    });
    if ("error" in result) {
      if (!("wrongKind" in result)) notePromoMiss(who.accountId);
      sendJson(res, { ok: false, code: "promo", error: result.error }, 400);
      return;
    }
    sendJson(res, { ok: true, added: result.credit, code: result.code });
  }),
);

promoCodesRouter.get(
  "/api/admin/promo-codes",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    res.setHeader("cache-control", "no-store");
    sendJson(res, { ok: true, codes: promoSummary(state) });
  }),
);

promoCodesRouter.post(
  "/api/admin/promo-codes",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const result = await exclusive(async () => {
      const state = await loadState();
      const made = newPromoCode(req.body, state.promoCodes);
      if ("error" in made) return made;
      state.promoCodes = [...(state.promoCodes ?? []), made.promo];
      await saveState(state);
      return { codes: promoSummary(state) };
    });
    if ("error" in result) {
      sendJson(res, { ok: false, code: "invalid", error: result.error }, 400);
      return;
    }
    sendJson(res, { ok: true, codes: result.codes }, 201);
  }),
);

promoCodesRouter.patch(
  "/api/admin/promo-codes/:code",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const code = normalizeCode(req.params.code);
    const off = (req.body ?? {}).off;
    if (typeof off !== "boolean") {
      sendJson(res, { ok: false, code: "invalid", error: "Send { off: true } or { off: false }." }, 400);
      return;
    }
    const codes = await exclusive(async () => {
      const state = await loadState();
      const promo = code ? state.promoCodes?.find((item) => item.code === code) : undefined;
      if (!promo) return null;
      if (off) promo.off = true;
      else delete promo.off;
      await saveState(state);
      return promoSummary(state);
    });
    if (!codes) {
      sendJson(res, { ok: false, code: "not_found", error: "No promo code with that name." }, 404);
      return;
    }
    sendJson(res, { ok: true, codes });
  }),
);

promoCodesRouter.delete(
  "/api/admin/promo-codes/:code",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const code = normalizeCode(req.params.code);
    const result = await exclusive(async () => {
      const state = await loadState();
      const promo = code ? state.promoCodes?.find((item) => item.code === code) : undefined;
      if (!promo) return { status: 404, error: "No promo code with that name." };
      // Used codes stay, so invoices and the activity log still make sense; turn them off instead.
      if (usedCount(promo) > 0 || heldCount(promo) > 0) return { status: 409, error: "This code has been used. Turn it off instead of deleting it." };
      state.promoCodes = (state.promoCodes ?? []).filter((item) => item.code !== promo.code);
      await saveState(state);
      return { codes: promoSummary(state) };
    });
    if ("error" in result) {
      sendJson(res, { ok: false, code: result.status === 404 ? "not_found" : "in_use", error: result.error }, result.status);
      return;
    }
    sendJson(res, { ok: true, codes: result.codes });
  }),
);

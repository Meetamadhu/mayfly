import express, { Router, type Request, type Response } from "express";
import { originMatchesHost } from "@/lib/admin";
import { createLimiter } from "@/lib/contact";
import { analyticsOf, asRange, countError, countView, errorPage, errorText, publicPage, sourceName } from "@/lib/site-stats";
import { changeStats, loadStats } from "@/lib/site-stats-store";
import { exclusive, loadState, saveState } from "@/lib/store";
import { isAdminRequest } from "../lib/account";
import { asyncHandler, sendJson } from "../lib/respond";
import { requireAdmin } from "../middleware/require-admin";
import { currentUser } from "./auth";

/**
 * Website numbers for Admin → Analytics (what is kept, and what isn't: site-stats.ts):
 *   POST /api/site/visit        { page, first?, ref?, utm? } one page view, sent by visit-tracker.tsx
 *   POST /api/site/error        { page, message } something broke in a visitor's browser
 *   POST /api/account/source    { ref?, utm? } where a new account's owner first came from; once, in its first day
 *   GET  /api/admin/analytics   ?range=7|30|90 the whole report (admins only)
 * The two site routes are open to anyone, so they only ever add to a count. Like the contact form they take JSON from
 * this site only, and are limited per address and overall. They answer 204 whether or not something was counted.
 */
export const analyticsRouter = Router();

const json = express.json({ limit: "4kb" });
const MINUTE = 60_000;
const viewsPerAddress = createLimiter(60, MINUTE);
const viewsOverall = createLimiter(3000, MINUTE);
const errorsPerAddress = createLimiter(20, 10 * MINUTE);
const errorsOverall = createLimiter(300, 60 * MINUTE);
const sourcePerAddress = createLimiter(20, 60 * MINUTE);

/** Long enough to sign up, find the email and sign in. */
const NEW_ACCOUNT_MS = 24 * 60 * MINUTE;

const BOT = /bot\b|crawl|spider|slurp|headless|lighthouse|pagespeed|monitor|facebookexternalhit|python|curl|wget/i;

const fromThisSite = (req: Request) => originMatchesHost((name) => req.get(name) ?? null);
const bodyOf = (req: Request) => (req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {});
const counted = (res: Response) => void res.status(204).set("Cache-Control", "no-store").end();
/** People's browsers on this site, other than the admin's own. */
const isVisitor = (req: Request) => Boolean(req.is("application/json")) && fromThisSite(req) && !BOT.test(req.get("user-agent") ?? "bot") && !isAdminRequest(req);

analyticsRouter.post("/api/site/visit", json, (req, res) => {
  const body = bodyOf(req);
  const page = publicPage(body.page);
  const address = req.ip ?? "unknown";
  if (page && isVisitor(req) && viewsPerAddress(address) && viewsOverall("all")) {
    const source = body.first === true ? sourceName(body, req.get("host")) : null;
    void changeStats((stats) => countView(stats, page, source));
  }
  counted(res);
});

analyticsRouter.post("/api/site/error", json, (req, res) => {
  const body = bodyOf(req);
  const message = errorText(body.message);
  const address = req.ip ?? "unknown";
  if (message && isVisitor(req) && errorsPerAddress(address) && errorsOverall("all")) {
    void changeStats((stats) => countError(stats, { kind: "page", where: errorPage(body.page), message }));
  }
  counted(res);
});

analyticsRouter.post(
  "/api/account/source",
  json,
  asyncHandler(async (req, res) => {
    if (!req.is("application/json") || !fromThisSite(req)) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    if (!sourcePerAddress(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now." }, 429);
      return;
    }
    const user = await currentUser(req);
    if (!user) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
      return;
    }
    const source = sourceName(bodyOf(req), req.get("host"));
    const open = (item: typeof user) => !item.source && Date.now() - Date.parse(item.createdAt) < NEW_ACCOUNT_MS;
    if (open(user)) {
      await exclusive(async () => {
        const state = await loadState();
        const found = state.users?.find((item) => item.id === user.id);
        if (!found || !open(found)) return;
        found.source = source;
        await saveState(state);
      });
    }
    sendJson(res, { ok: true });
  }),
);

analyticsRouter.get(
  "/api/admin/analytics",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const [stats, state] = await Promise.all([loadStats(), loadState()]);
    sendJson(res, { ok: true, ...analyticsOf(stats, state, asRange(req.query.range)) });
  }),
);

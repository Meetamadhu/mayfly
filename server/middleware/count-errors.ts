import type { NextFunction, Request, Response } from "express";
import { countError, errorPage } from "@/lib/site-stats";
import { changeStats } from "@/lib/site-stats-store";

/**
 * Counts answers with status 500, Mayfly's own failures, for Admin → Analytics. Other 5xx answers are expected ones: a
 * build that failed, a health check saying no. Previews are left out: their errors belong to the pull request.
 * Only the address's pattern is kept ("/api/admin/accounts/:id"), never the ids in it. The details are in the server log.
 */
export function countServerErrors(req: Request, res: Response, next: NextFunction) {
  const path = req.path;
  if (path === "/p" || path.startsWith("/p/") || path.startsWith("/_next/")) {
    next();
    return;
  }
  res.on("finish", () => {
    if (res.statusCode !== 500) return;
    const route = (req.route as { path?: unknown } | undefined)?.path;
    const where = typeof route === "string" ? route : path.startsWith("/api/") ? "/api" : errorPage(path);
    void changeStats((stats) => countError(stats, { kind: "server", where, message: `${req.method} request failed on the server (500)` }));
  });
  next();
}

import type { NextFunction, Request, Response } from "express";
import { adminTwoStepOn, presentsAdminToken } from "@/lib/admin";
import { twoStepSwitchedOff } from "@/lib/two-step";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * A request made on the server itself: from this machine, and not passed on by a proxy such as Caddy (which always
 * adds X-Forwarded-For), so a visitor from the internet never counts as local.
 */
export function isLocalRequest(req: Request) {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) return false;
  return !req.headers["x-forwarded-for"] && !req.headers["forwarded"] && !req.headers["x-real-ip"];
}

/**
 * With two-step sign-in on, the admin token alone (x-mayfly-admin or Authorization: Bearer) works only for scripts on
 * the server itself. From anywhere else it is refused, so a leaked token can't be used to skip the code.
 */
export function adminTokenLocal(req: Request, res: Response, next: NextFunction) {
  if (!adminTwoStepOn() || twoStepSwitchedOff() || isLocalRequest(req)) {
    next();
    return;
  }
  const header = (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
  if (!presentsAdminToken(header)) {
    next();
    return;
  }
  res.status(401).set("Cache-Control", "no-store").json({
    ok: false,
    code: "two_step_token",
    error: "Two-step sign-in is on, so the admin token works only on the server itself. Sign in on the admin page with your code instead.",
  });
}

import type { Request, RequestHandler } from "express";
import { cookieFrom, issueUserSession, USER_COOKIE, userIdFromViewAs } from "@/lib/accounts";
import { ADMIN_COOKIE, checkAdmin } from "@/lib/admin";
import { sendJson } from "../lib/respond";

/**
 * "View as client" for the Mayfly admin. While an admin is signed in and holds a view-as cookie (a signed session
 * view-as token for the client, made by POST /api/admin/view-as, signed with its own key so it is never a sign-in), every request is handled as that client's: the client's cookie
 * stands in for the admin's own user cookie, and outside /api/admin the admin's sign-in is hidden. It is read-only: anything but GET/HEAD is refused, apart from stopping
 * and signing out. Without a valid admin session the view-as cookie does nothing.
 */
export const VIEW_AS_COOKIE = "mayfly_view_as";

/** Requests that still go through while viewing as someone. */
const ALLOWED_WRITES = new Set(["POST /api/admin/view-as", "DELETE /api/admin/view-as", "DELETE /api/admin/session"]);

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

export function viewAsCookie(value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${VIEW_AS_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${maxAge > 0 ? "" : "; Max-Age=0"}${secure}`;
}

/** The client an admin request is viewing as, or null. */
export function viewingAs(req: Request): string | null {
  return (req as Request & { mayflyViewAs?: string }).mayflyViewAs ?? null;
}

export const viewAs: RequestHandler = (req, res, next) => {
  const token = cookieFrom(req.headers.cookie, VIEW_AS_COOKIE);
  if (!token) return next();
  const userId = userIdFromViewAs(token);
  // The admin check reads the admin cookie, never the client's, so it is made before the cookie is swapped.
  const admin = checkAdmin({ method: "GET", header: header(req) }) === null;
  if (!userId || !admin) return next();
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && !ALLOWED_WRITES.has(`${method} ${req.path}`)) {
    sendJson(res, { ok: false, code: "read_only", error: "You're viewing as a client, which is read-only. Stop viewing to make changes." }, 403);
    return;
  }
  // Outside /api/admin the admin's own sign-in is set aside too, so every page and API answers exactly as it would
  // for the client (their previews only, no admin buttons). Admin routes keep it, to stop viewing or go back.
  const keepAdmin = req.path.startsWith("/api/admin/");
  const others = (req.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${USER_COOKIE}=`) && (keepAdmin || !part.startsWith(`${ADMIN_COOKIE}=`)));
  // The client's session exists only inside this request: it is never sent to the browser, and the preview proxy
  // strips Mayfly's cookies before anything reaches a preview app.
  const session = issueUserSession(userId);
  if (!session) return next();
  req.headers.cookie = [...others, `${USER_COOKIE}=${session}`].join("; ");
  if (!keepAdmin) delete req.headers.authorization;
  (req as Request & { mayflyViewAs?: string }).mayflyViewAs = userId;
  next();
};

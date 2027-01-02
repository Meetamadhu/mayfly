import { randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { sendJson } from "../lib/respond";

/** Preview apps run pull-request code and set their own headers, so Mayfly leaves their responses alone. */
function isPreviewPath(path: string) {
  return path === "/p" || path.startsWith("/p/");
}

/**
 * Standard browser protections for Mayfly's own pages and API:
 * - only Mayfly itself may show its pages in a frame (the preview viewer does), so another site can't
 *   load the admin pages invisibly and trick someone into clicking;
 * - browsers keep to HTTPS once they've seen it (only sent over HTTPS, where it counts);
 * - files are read as the type they say they are;
 * - other sites get only the site's address, not the full link, when someone follows a link out;
 * - pages can't ask for the camera, microphone or location.
 */
/** Carries this response's script nonce to the pages (src/app/layout.tsx reads it). Never taken from a visitor. */
export const NONCE_HEADER = "x-mayfly-nonce";

/**
 * The page's Content-Security-Policy. In production only scripts carrying this response's nonce run (Next.js adds it
 * to its own scripts when it finds the policy on the request), plus scripts those load ('strict-dynamic', which
 * Razorpay's checkout needs). An injected <script>, an onerror="..." attribute or a javascript: link doesn't run.
 * The one worker is public/sw.js, which shows notifications.
 * The dev server needs eval, so there only frames are limited.
 */
export function contentSecurityPolicy(nonce: string, production = process.env.NODE_ENV === "production") {
  if (!production) return "frame-ancestors 'self'";
  return `frame-ancestors 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; worker-src 'self'; object-src 'none'; base-uri 'self'`;
}

export function siteHeaders(req: Request, res: Response, next: NextFunction) {
  // Only Mayfly says what the nonce is.
  delete req.headers[NONCE_HEADER];
  delete req.headers["content-security-policy"];
  delete req.headers["content-security-policy-report-only"];
  if (isPreviewPath(req.path)) {
    next();
    return;
  }
  const nonce = randomBytes(16).toString("base64");
  const policy = contentSecurityPolicy(nonce);
  // Next.js reads the nonce from the request's policy and puts it on every script it writes.
  req.headers["content-security-policy"] = policy;
  req.headers[NONCE_HEADER] = nonce;
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", policy);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  const https = req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https";
  if (https) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  next();
}

/** An API address that doesn't exist answers in JSON like the rest of the API, not with the HTML "not found" page. */
export function apiNotFound(_req: Request, res: Response) {
  sendJson(res, { ok: false, code: "not_found", error: "There is no API at this address." }, 404);
}

/**
 * Next.js marks pages it builds ahead of time as cacheable for a year by shared caches (s-maxage=31536000). Fine
 * for its hashed files under /_next/static, but for a page it means a CDN put in front of Mayfly later would keep
 * serving the old page after an update. Pages are asked to check back each time instead; the hashed files keep
 * their long cache.
 */
export function freshPages(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith("/_next/")) {
    next();
    return;
  }
  const setHeader = res.setHeader.bind(res);
  res.setHeader = ((name: string, value: number | string | readonly string[]) => {
    if (name.toLowerCase() === "cache-control" && /s-maxage=31536000/.test(String(value))) {
      return setHeader(name, "public, max-age=0, must-revalidate");
    }
    return setHeader(name, value);
  }) as typeof res.setHeader;
  next();
}

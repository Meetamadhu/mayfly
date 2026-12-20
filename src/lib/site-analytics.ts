import { headers } from "next/headers";

/**
 * Google Analytics 4 and Google Search Console. Both are off until their setting is filled in:
 *   GA_MEASUREMENT_ID          G-XXXXXXXXXX, from Google Analytics → Admin → Data streams
 *   GOOGLE_SITE_VERIFICATION   the content="…" value of Search Console's HTML tag method
 * They're read when a page is served, so changing them needs a restart, not a rebuild.
 */

export function gaMeasurementId(): string | null {
  const id = process.env.GA_MEASUREMENT_ID?.trim().toUpperCase() ?? "";
  return /^G-[A-Z0-9]{4,20}$/.test(id) ? id : null;
}

export function googleSiteVerification(): string | null {
  const code = process.env.GOOGLE_SITE_VERIFICATION?.trim() ?? "";
  return /^[A-Za-z0-9_-]{10,100}$/.test(code) ? code : null;
}

/** The address visitors use, e.g. https://mayflypreviews.cv, for the sitemap and robots file. */
export async function siteOrigin(): Promise<string> {
  const configured = process.env.PREVIEW_BASE_URL?.trim().replace(/\/$/, "");
  if (configured && !/localhost|127\.0\.0\.1/.test(configured)) return configured;
  const headerList = await headers();
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host") ?? "localhost:3000";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/site-analytics";

export const dynamic = "force-dynamic";

const PRIVATE_PATHS = [
  "/admin",
  "/activity",
  "/billing",
  "/board",
  "/checkout",
  "/cost",
  "/messages",
  "/ops",
  "/password",
  "/account",
  "/payments",
  "/pr-comments",
  "/preview",
  "/preview-settings",
  "/repositories",
  "/reset",
  "/review",
  "/team",
  "/unsubscribe",
  "/view",
  "/api",
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = await siteOrigin();
  return {
    rules: { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
    sitemap: `${origin}/sitemap.xml`,
  };
}

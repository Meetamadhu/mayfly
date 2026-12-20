import type { MetadataRoute } from "next";
import { DOC_PAGES, docHref } from "@/lib/docs-content";
import { siteOrigin } from "@/lib/site-analytics";
import { siteForPages } from "@/lib/site-bridge";
import { emptySiteSections } from "@/lib/site-content";

export const dynamic = "force-dynamic";

const PAGES: { path: string; section?: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/pricing", priority: 0.9 },
  { path: "/services", priority: 0.8 },
  { path: "/about", priority: 0.7 },
  { path: "/docs", priority: 0.7 },
  { path: "/faq", priority: 0.6 },
  { path: "/contact", priority: 0.6 },
  { path: "/app", priority: 0.5 },
  { path: "/blog", section: "blog", priority: 0.6 },
  { path: "/careers", section: "careers", priority: 0.4 },
  { path: "/clients", section: "clients", priority: 0.4 },
  { path: "/testimonials", section: "testimonials", priority: 0.4 },
  { path: "/privacy", priority: 0.2 },
  { path: "/terms", priority: 0.2 },
  { path: "/policies", priority: 0.2 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await siteOrigin();
  const site = await siteForPages();
  const empty = new Set<string>(emptySiteSections(site));
  const entries: MetadataRoute.Sitemap = PAGES.filter((page) => !page.section || !empty.has(page.section)).map(
    (page) => ({ url: `${origin}${page.path === "/" ? "" : page.path}`, priority: page.priority }),
  );
  for (const doc of DOC_PAGES) {
    if (doc.slug) entries.push({ url: `${origin}${docHref(doc)}`, priority: 0.5 });
  }
  for (const post of site.posts) {
    if (post.slug && post.sample !== true) {
      entries.push({ url: `${origin}/blog/${post.slug}`, lastModified: post.updatedAt, priority: 0.5 });
    }
  }
  for (const job of site.jobs) {
    if (job.slug && job.sample !== true) {
      entries.push({ url: `${origin}/careers/${job.slug}`, lastModified: job.updatedAt, priority: 0.3 });
    }
  }
  return entries;
}

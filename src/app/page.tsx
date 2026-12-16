import type { Metadata } from "next";
import { Landing } from "@/components/landing";
import { siteForPages } from "@/lib/site-bridge";
import type { PublicSite } from "@/lib/site-content";

export async function generateMetadata(): Promise<Metadata> {
  const home = (await siteForPages()).pages.home;
  return typeof home.description === "string" && home.description ? { description: home.description } : {};
}

export default async function HomePage() {
  const site = await siteForPages();
  // Only what the home page shows goes to the browser.
  const home: PublicSite = {
    ...site,
    pages: { ...site.pages, home: site.pages.home },
    faqs: site.faqs.filter((faq) => faq.home === true),
    testimonials: site.testimonials.filter((t) => t.featured === true && t.sample !== true).slice(0, 3),
    clients: site.clients.slice(0, 12),
    posts: [],
    jobs: [],
    services: [],
    team: [],
    milestones: [],
    legal: { privacy: {}, terms: {} },
  };
  return <Landing site={home} />;
}

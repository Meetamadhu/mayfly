import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { Landing } from "@/components/landing";
import { siteForPages } from "@/lib/site-bridge";
import type { PublicSite } from "@/lib/site-content";

export async function generateMetadata(): Promise<Metadata> {
  const home = (await siteForPages()).pages.home;
  const title = "Mayfly: Sleeping preview environments for pull requests";
  const description = typeof home.description === "string" && home.description ? home.description : undefined;
  const image = {
    url: "/media/mayfly-intro-poster.jpg",
    width: 848,
    height: 480,
    alt: "Mayfly: every pull request deserves its own environment.",
  };
  return {
    title,
    ...(description ? { description } : {}),
    openGraph: { title, images: [image], ...(description ? { description } : {}) },
    twitter: { card: "summary_large_image", title, images: [image.url], ...(description ? { description } : {}) },
  };
}

export default async function HomePage() {
  const site = await siteForPages();
  // Only what the home page shows goes to the browser.
  const home: PublicSite = {
    ...site,
    pages: { ...site.pages, home: site.pages.home },
    faqs: site.faqs.filter((faq) => faq.home === true),
    testimonials: site.testimonials.filter((t) => t.featured === true && t.sample !== true).slice(0, 3),
    clients: site.clients.filter((c) => c.sample !== true).slice(0, 12),
    posts: [],
    jobs: [],
    services: site.services.filter((item) => item.published !== false).slice(0, 3),
    team: [],
    milestones: [],
    legal: { privacy: {}, terms: {} },
  };
  // Inside the app shell, so the home page shares the site header and footer.
  return (
    <AppShell active="home">
      <Landing site={home} inShell />
    </AppShell>
  );
}

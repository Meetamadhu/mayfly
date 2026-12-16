import type { Metadata } from "next";
import { LegalPage } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  const site = await siteForPages();
  return { title: `${String(site.legal.privacy.title || "Privacy Policy")} · Mayfly` };
}

export default async function Page() {
  return <LegalPage site={await siteForPages()} which="privacy" />;
}

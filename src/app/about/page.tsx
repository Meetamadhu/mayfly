import type { Metadata } from "next";
import { AboutPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "about", "About us");
}

export default async function Page() {
  return <AboutPage site={await siteForPages()} />;
}

import type { Metadata } from "next";
import { ServicesPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "services", "Services");
}

export default async function Page() {
  return <ServicesPage site={await siteForPages()} />;
}

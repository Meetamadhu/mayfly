import type { Metadata } from "next";
import { CareersPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "careers", "Careers", "Careers");
}

export default async function Page() {
  return <CareersPage site={await siteForPages()} />;
}

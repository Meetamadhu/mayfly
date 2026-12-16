import type { Metadata } from "next";
import { FaqPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "faq", "FAQs");
}

export default async function Page() {
  return <FaqPage site={await siteForPages()} />;
}

import type { Metadata } from "next";
import { TestimonialsPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "testimonials", "Testimonials");
}

export default async function Page() {
  return <TestimonialsPage site={await siteForPages()} />;
}

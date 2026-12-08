import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocsPage } from "@/components/docs-page";
import { DOC_PAGES, findDoc } from "@/lib/docs-content";

type RouteContext = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return DOC_PAGES.filter((page) => page.slug).map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({ params }: RouteContext): Promise<Metadata> {
  const page = findDoc((await params).slug);
  return page ? { title: `${page.title} · Mayfly docs`, description: page.summary } : {};
}

export default async function DocPageRoute({ params }: RouteContext) {
  const { slug } = await params;
  if (!slug || !findDoc(slug)) notFound();
  return <DocsPage slug={slug} />;
}

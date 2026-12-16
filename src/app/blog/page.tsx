import type { Metadata } from "next";
import { BlogPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "blog", "Blog");
}

export default async function Page({ searchParams }: { searchParams: Promise<{ kind?: string | string[] }> }) {
  const kind = (await searchParams).kind;
  const value = typeof kind === "string" && /^[a-z]{1,20}$/.test(kind) ? kind : null;
  return <BlogPage site={await siteForPages()} kind={value} />;
}

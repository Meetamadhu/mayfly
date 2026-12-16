import type { Metadata } from "next";
import { ClientsPage, pageMeta } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta(await siteForPages(), "clients", "Clients and partners");
}

export default async function Page() {
  return <ClientsPage site={await siteForPages()} />;
}

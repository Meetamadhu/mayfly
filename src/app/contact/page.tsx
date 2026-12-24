import type { Metadata } from "next";
import { ContactPage } from "@/components/contact-page";
import { siteForPages } from "@/lib/site-bridge";

export async function generateMetadata(): Promise<Metadata> {
  const page = (await siteForPages()).pages.contact;
  return {
    title: `${typeof page.title === "string" && page.title ? page.title : "Contact us"} · Mayfly`,
    description: typeof page.description === "string" && page.description ? page.description : "Write to the Mayfly team about a pilot, pricing or a problem, and we'll reply by email.",
  };
}

export default async function Contact({ searchParams }: { searchParams: Promise<{ topic?: string | string[] }> }) {
  const { topic } = await searchParams;
  return <ContactPage page={(await siteForPages()).pages.contact} topicLink={typeof topic === "string" ? topic : undefined} />;
}

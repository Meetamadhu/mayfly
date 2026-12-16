import type { Metadata } from "next";
import { SiteAdmin } from "@/components/site-admin";

export const metadata: Metadata = {
  title: "Website · Admin · Mayfly",
  description: "Edit the public website's pages, posts, jobs and pictures.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

export default function WebsiteAdmin() {
  return <SiteAdmin />;
}

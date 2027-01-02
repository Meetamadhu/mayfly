import type { Metadata } from "next";
import { SiteAdmin } from "@/components/site-admin";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Content · Admin · Mayfly",
  description: "Edit the public website's pages, posts, jobs and pictures.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

export default function WebsiteAdmin() {
  return (
    <AdminFirst>
      <SiteAdmin />
    </AdminFirst>
  );
}

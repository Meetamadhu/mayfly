import type { Metadata } from "next";
import { AnnouncementsPage } from "@/components/announcements-page";
import { requireAdminPage } from "@/lib/admin-gate";

export const metadata: Metadata = {
  title: "Announcements · Admin · Mayfly",
  description: "Write to Mayfly's users by email or notification.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

export default async function Announcements() {
  await requireAdminPage("/admin/announcements");
  return <AnnouncementsPage />;
}

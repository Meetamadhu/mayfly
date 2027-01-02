import type { Metadata } from "next";
import { AnalyticsPage } from "@/components/analytics-page";
import { requireAdminPage } from "@/lib/admin-gate";

export const metadata: Metadata = {
  title: "Analytics · Admin · Mayfly",
  description: "Website visits, sign-ups, errors and ratings.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

export default async function Analytics() {
  await requireAdminPage("/admin/analytics");
  return <AnalyticsPage />;
}

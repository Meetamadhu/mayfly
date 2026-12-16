import type { Metadata } from "next";
import { PreviewSettingsPage } from "@/components/preview-settings-page";
import { requireAdminPage } from "@/lib/admin-gate";

export const metadata: Metadata = {
  title: "Preview settings · Mayfly",
  description: "The size and test values each repository's previews get.",
};

export const dynamic = "force-dynamic";

export default async function PreviewSettings() {
  await requireAdminPage("/preview-settings");
  return <PreviewSettingsPage />;
}

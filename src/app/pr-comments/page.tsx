import type { Metadata } from "next";
import { PrCommentsPage } from "@/components/pr-comments-page";
import { requireAdminPage } from "@/lib/admin-gate";

export const metadata: Metadata = {
  title: "PR comments · Mayfly",
  description: "The comment and check Mayfly keeps on each pull request.",
};

export const dynamic = "force-dynamic";

/** Comment text is only shown to admins (the public API leaves it out), so the page is admin only. */
export default async function PrComments() {
  await requireAdminPage("/pr-comments");
  return <PrCommentsPage />;
}

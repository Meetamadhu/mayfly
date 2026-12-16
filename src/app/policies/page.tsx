import type { Metadata } from "next";
import { PoliciesPage } from "@/components/policies-page";
import { requireAdminPage } from "@/lib/admin-gate";

export const metadata: Metadata = {
  title: "Lifetime rules · Mayfly",
  description: "How long previews live, when they sleep, and what keeps them around.",
};

export const dynamic = "force-dynamic";

export default async function Policies() {
  await requireAdminPage("/policies");
  return <PoliciesPage />;
}

import { AdminPanel } from "@/components/admin-panel";
import { requireAdminPage } from "@/lib/admin-gate";

export async function AdminScreen({ nextPath, tab }: { nextPath: string; tab: "previews" | "people" | "settings" }) {
  await requireAdminPage(nextPath);
  return <AdminPanel initialTab={tab} />;
}

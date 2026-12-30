import { AdminPanel } from "@/components/admin-panel";
import { requireAdminPage } from "@/lib/admin-gate";
import type { AdminPageTab } from "@/lib/admin-tabs";

export async function AdminScreen({ nextPath, tab }: { nextPath: string; tab: AdminPageTab }) {
  await requireAdminPage(nextPath);
  return <AdminPanel initialTab={tab} />;
}

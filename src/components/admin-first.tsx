import type { ReactNode } from "react";
import { AdminKnownProvider } from "@/components/admin-known";
import { adminSignedIn } from "@/lib/admin-gate";

/**
 * For pages that are not only the admin's. The admin gets the admin menu from the first paint, not the website's header
 * until the browser has checked. Only the look depends on this: every API still makes its own check. While viewing as a
 * client, the admin cookie is taken off page requests (server/middleware/view-as.ts), so this is false then.
 */
export async function AdminFirst({ children }: { children: ReactNode }) {
  const known = await adminSignedIn().catch(() => false);
  return <AdminKnownProvider known={known}>{children}</AdminKnownProvider>;
}

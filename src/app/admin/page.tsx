import type { Metadata } from "next";
import { adminTabFrom } from "@/lib/admin-tabs";
import { AdminScreen } from "./screen";

export const metadata: Metadata = {
  title: "Admin · Mayfly",
  description: "Mayfly's admin dashboard: previews, accounts and money.",
};

export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) query.set(key, first);
  }
  const search = query.toString();
  return <AdminScreen nextPath={search ? `/admin?${search}` : "/admin"} tab={adminTabFrom(search, "")} />;
}

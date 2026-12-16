import type { Metadata } from "next";
import { AdminScreen } from "./screen";

export const metadata: Metadata = {
  title: "Admin · Mayfly",
  description: "Open, sleep, and remove Mayfly previews.",
};

export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const params = await searchParams;
  const tab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const openTab = tab === "people" || tab === "settings" ? tab : "previews";
  const nextPath = openTab === "previews" ? "/admin" : `/admin?tab=${openTab}`;
  return <AdminScreen nextPath={nextPath} tab={openTab} />;
}

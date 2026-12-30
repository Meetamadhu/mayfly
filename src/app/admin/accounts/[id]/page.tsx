import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAccountPage } from "@/components/admin-account-page";
import { requireAdminPage } from "@/lib/admin-gate";

export const metadata: Metadata = { title: "Client account · Mayfly", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[\w-]{1,64}$/.test(id)) notFound();
  await requireAdminPage(`/admin/accounts/${id}`);
  return <AdminAccountPage id={id} />;
}

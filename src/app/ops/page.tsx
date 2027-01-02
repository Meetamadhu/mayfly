import type { Metadata } from "next";
import { OpsPage } from "@/components/ops-page";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Health & ops · Mayfly",
  description: "Host health, capacity, and the audit log.",
};

export default function Ops() {
  return (
    <AdminFirst>
      <OpsPage />
    </AdminFirst>
  );
}

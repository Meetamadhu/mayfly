import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Dashboard · Mayfly",
  description: "Live pull request previews: running, sleeping and building.",
};

export default function BoardPage() {
  return (
    <AdminFirst>
      <Dashboard />
    </AdminFirst>
  );
}

import type { Metadata } from "next";
import { ActivityPage } from "@/components/activity-page";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Activity · Mayfly",
  description: "Every build, sleep, wake and removal across Mayfly previews.",
};

export default function Activity() {
  return (
    <AdminFirst>
      <ActivityPage />
    </AdminFirst>
  );
}

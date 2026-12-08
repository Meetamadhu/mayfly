import type { Metadata } from "next";
import { ResetPage } from "@/components/reset-page";

export const metadata: Metadata = { title: "Set a new password · Mayfly", robots: { index: false } };

export default function Page() {
  return <ResetPage />;
}

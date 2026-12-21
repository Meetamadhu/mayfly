import type { Metadata } from "next";
import { PasswordPage } from "@/components/password-page";

export const metadata: Metadata = { title: "Your account · Mayfly", robots: { index: false } };

export default function Page() {
  return <PasswordPage />;
}

import type { Metadata } from "next";
import { PasswordPage } from "@/components/password-page";

export const metadata: Metadata = { title: "Password · Mayfly" };

export default function Page() {
  return <PasswordPage />;
}

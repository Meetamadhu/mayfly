import type { Metadata } from "next";
import { ConfirmEmail } from "@/components/confirm-email";

export const metadata: Metadata = { title: "Confirm your email · Mayfly" };

export default function Page() {
  return <ConfirmEmail />;
}

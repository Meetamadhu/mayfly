import type { Metadata } from "next";
import { BillingPage } from "@/components/billing-page";

export const metadata: Metadata = {
  title: "Billing · Mayfly",
  description: "Payments, receipts and usage for this Mayfly.",
};

export default function Billing() {
  return <BillingPage />;
}

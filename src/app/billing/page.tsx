import type { Metadata } from "next";
import { BillingPage } from "@/components/billing-page";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Billing · Mayfly",
  description: "Payments, receipts and usage for this Mayfly.",
};

export default function Billing() {
  return (
    <AdminFirst>
      <BillingPage />
    </AdminFirst>
  );
}

import type { Metadata } from "next";
import { PaymentsPage } from "@/components/payments-page";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Payments · Mayfly",
  description: "Every payment Razorpay confirmed for this Mayfly, with receipts.",
};

export default function Payments() {
  return (
    <AdminFirst>
      <PaymentsPage />
    </AdminFirst>
  );
}

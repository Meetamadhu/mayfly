import type { Metadata } from "next";
import { PaymentsPage } from "@/components/payments-page";

export const metadata: Metadata = {
  title: "Payments · Mayfly",
  description: "Every payment Razorpay confirmed for this Mayfly, with receipts.",
};

export default function Payments() {
  return <PaymentsPage />;
}

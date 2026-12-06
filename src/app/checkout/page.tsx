import type { Metadata } from "next";
import { CheckoutPage } from "@/components/checkout-page";

export const metadata: Metadata = {
  title: "Add credit · Mayfly",
  description: "Add prepaid credit to Mayfly through Razorpay.",
};

export default function Checkout() {
  return <CheckoutPage />;
}

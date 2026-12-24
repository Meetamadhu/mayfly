import type { Metadata } from "next";
import { PricingPage } from "@/components/pricing-page";
import { PLAN_START_CREDIT, razorpaySettings } from "@/lib/billing";
import { sizeSpecs } from "@/lib/sizes";

export const metadata: Metadata = {
  title: "Pricing · Mayfly",
  description: "Mayfly's plans: how many previews run at once, for how many repositories, and in which sizes.",
};

/** The plans, sizes and payment notes are in the page from the start, for search engines and slow connections. */
export default function Pricing() {
  const { enabled, mode } = razorpaySettings();
  return <PricingPage payments={{ enabled, mode, planStartCredit: PLAN_START_CREDIT }} specs={sizeSpecs()} />;
}

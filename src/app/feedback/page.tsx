import type { Metadata } from "next";
import { FeedbackPage } from "@/components/feedback-page";

export const metadata: Metadata = { title: "Send feedback · Mayfly" };

export default function Page() {
  return <FeedbackPage />;
}

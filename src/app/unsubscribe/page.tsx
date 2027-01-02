import type { Metadata } from "next";
import { UnsubscribePage } from "@/components/unsubscribe-page";

export const metadata: Metadata = { title: "Stop emails · Mayfly", robots: { index: false } };

export default function Page() {
  return <UnsubscribePage />;
}

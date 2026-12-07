import type { Metadata } from "next";
import { JoinPage } from "@/components/join-page";

export const metadata: Metadata = { title: "Join a team · Mayfly" };

export default function Page() {
  return <JoinPage />;
}

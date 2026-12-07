import type { Metadata } from "next";
import { TeamPage } from "@/components/team-page";

export const metadata: Metadata = { title: "Team · Mayfly" };

export default function Page() {
  return <TeamPage />;
}

import type { Metadata } from "next";
import { ReposPage } from "@/components/repos-page";

export const metadata: Metadata = { title: "Repositories · Mayfly" };

export default function Page() {
  return <ReposPage />;
}

import type { Metadata } from "next";
import { TwoStepSignIn } from "@/components/two-step-signin";

export const metadata: Metadata = { title: "Sign-in code · Mayfly" };

export default function Page() {
  return <TwoStepSignIn />;
}

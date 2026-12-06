import type { Metadata } from "next";
import { SignInPage } from "@/components/signin-page";

export const metadata: Metadata = { title: "Sign in · Mayfly" };

export default function Page() {
  return <SignInPage />;
}

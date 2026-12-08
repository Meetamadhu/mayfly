import type { Metadata } from "next";
import { DocsPage } from "@/components/docs-page";

export const metadata: Metadata = {
  title: "Docs · Mayfly",
  description: "How Mayfly's pull request previews work: getting started, building your app, teams, billing and running your own server.",
};

export default function Docs() {
  return <DocsPage slug="" />;
}

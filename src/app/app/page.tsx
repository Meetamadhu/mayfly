import type { Metadata } from "next";
import { AppDownloadPage } from "@/components/app-download-page";

export const metadata: Metadata = {
  title: "Get the app · Mayfly",
  description: "Mayfly on Android and iPhone: open previews, see which are awake or asleep, and keep one up for a demo.",
};

export default function GetTheApp() {
  return <AppDownloadPage />;
}

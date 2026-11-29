import type { Metadata } from "next";
import { MessagesPage } from "@/components/messages-page";

export const metadata: Metadata = {
  title: "Messages · Mayfly",
  description: "Messages sent from the Contact us page.",
};

export default function Messages() {
  return <MessagesPage />;
}

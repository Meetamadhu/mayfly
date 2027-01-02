import type { Metadata } from "next";
import { MessagesPage } from "@/components/messages-page";
import { AdminFirst } from "@/components/admin-first";

export const metadata: Metadata = {
  title: "Admin messages · Mayfly",
  description: "Messages sent from the Contact us page.",
};

export default function Messages() {
  return (
    <AdminFirst>
      <MessagesPage />
    </AdminFirst>
  );
}

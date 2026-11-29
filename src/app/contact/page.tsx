import type { Metadata } from "next";
import { ContactPage } from "@/components/contact-page";

export const metadata: Metadata = {
  title: "Contact us · Mayfly",
  description: "Write to the Mayfly team about a pilot, pricing or a problem, and we'll reply by email.",
};

export default function Contact() {
  return <ContactPage />;
}

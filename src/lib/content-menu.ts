/** The sections of Admin → Content, in order. The editor (site-admin.tsx) and the admin menu (admin-frame.tsx) share them. */
export const CONTENT_MENU = [
  { id: "home", label: "Home", group: "Pages", icon: "home" },
  { id: "about", label: "About us", group: "Pages", icon: "info" },
  { id: "services", label: "Services and products", group: "Pages", icon: "box" },
  { id: "careers", label: "Careers", group: "Pages", icon: "case" },
  { id: "blog", label: "Blog", group: "Pages", icon: "pen" },
  { id: "contact", label: "Contact us", group: "Pages", icon: "phone" },
  { id: "clients", label: "Clients and partners", group: "Pages", icon: "users" },
  { id: "testimonials", label: "Testimonials", group: "Pages", icon: "quote" },
  { id: "faq", label: "FAQs", group: "Pages", icon: "help" },
  { id: "legal", label: "Privacy and Terms", group: "Pages", icon: "shield" },
  { id: "hiring", label: "Hiring", group: "Library", icon: "chart" },
  { id: "applications", label: "Job applications", group: "Library", icon: "inbox" },
  { id: "media", label: "Pictures and media", group: "Library", icon: "image" },
  { id: "access", label: "Who can edit", group: "Library", icon: "key" },
  { id: "log", label: "Change log", group: "Library", icon: "clock" },
] as const;

export type ContentSectionId = (typeof CONTENT_MENU)[number]["id"];

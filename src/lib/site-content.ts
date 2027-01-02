/**
 * The website's editable content (Admin → Website): page headings and text, services, blog posts, job openings,
 * clients and partners, testimonials, FAQs, team members, the company's journey, contact details and the legal
 * pages. Kept apart from Mayfly's working state (see site-store.ts) so the website can grow without slowing the
 * previews down.
 *
 * Everything here is plain data checked field by field against COLLECTIONS and PAGE_FIELDS, the same lists the
 * admin editor is built from. Long text is "simple formatting" (see rich-text.ts): never HTML, so nothing an editor
 * types can run as a script on the site. This file has no server imports, so the editor and the pages use it too.
 */

export const SITE_ROLES = ["editor", "writer", "hiring"] as const;
export type SiteRole = (typeof SITE_ROLES)[number];
export const ROLE_LABELS: Record<SiteRole, string> = {
  editor: "Content editor",
  writer: "Blog writer",
  hiring: "Hiring manager",
};
export const ROLE_HELP: Record<SiteRole, string> = {
  editor: "Every page, list, picture and job application on the website. Not who has access.",
  writer: "Blog posts and pictures only.",
  hiring: "Job openings, the Careers page and job applications only.",
};

/** One field of an editable item. The editor draws a form from these, and the server checks against them. */
export type FieldSpec =
  | { key: string; label: string; kind: "text"; max: number; required?: boolean; help?: string; placeholder?: string }
  | { key: string; label: string; kind: "long"; max: number; required?: boolean; help?: string; rows?: number }
  | { key: string; label: string; kind: "rich"; max: number; required?: boolean; help?: string; rows?: number }
  | { key: string; label: string; kind: "choice"; options: { value: string; label: string }[]; help?: string }
  | { key: string; label: string; kind: "flag"; help?: string }
  | { key: string; label: string; kind: "image"; help?: string }
  | { key: string; label: string; kind: "link"; help?: string; placeholder?: string }
  | { key: string; label: string; kind: "video"; help?: string }
  | { key: string; label: string; kind: "email"; help?: string }
  | { key: string; label: string; kind: "date"; help?: string }
  | { key: string; label: string; kind: "rating"; help?: string }
  | { key: string; label: string; kind: "lines"; max: number; maxEach: number; help?: string };

export type CollectionKey = "services" | "posts" | "jobs" | "clients" | "testimonials" | "faqs" | "team" | "milestones";

export type CollectionSpec = {
  key: CollectionKey;
  /** What one item is called ("service", "blog post"). */
  noun: string;
  title: string;
  help: string;
  /** The field shown as the item's name in lists. */
  nameField: string;
  /** Items with a web address of their own get a slug made from this field. */
  slugFrom?: string;
  max: number;
  fields: FieldSpec[];
  /** Roles (besides the admin) that may change these. */
  roles: SiteRole[];
};

const PUBLISHED: FieldSpec = { key: "published", label: "Show on the website", kind: "flag", help: "Off keeps it as a draft only editors can see." };

export const COLLECTIONS: CollectionSpec[] = [
  {
    key: "services",
    noun: "service or product",
    title: "Services and products",
    help: "What you offer, shown on the Services page. Plan prices people pay are set by Mayfly's billing, not here; the price note is only text.",
    nameField: "name",
    slugFrom: "name",
    max: 50,
    roles: ["editor"],
    fields: [
      { key: "name", label: "Name", kind: "text", max: 80, required: true },
      { key: "summary", label: "One-line summary", kind: "text", max: 200, required: true },
      { key: "body", label: "Details", kind: "rich", max: 8000, rows: 8 },
      { key: "features", label: "Features (one per line)", kind: "lines", max: 12, maxEach: 120 },
      { key: "priceNote", label: "Price note", kind: "text", max: 80, placeholder: "From ₹1.50 an awake hour" },
      { key: "ctaLabel", label: "Button text", kind: "text", max: 40, placeholder: "Start free" },
      { key: "ctaHref", label: "Button link", kind: "link", placeholder: "/signin?tab=signup" },
      { key: "image", label: "Picture", kind: "image" },
      PUBLISHED,
    ],
  },
  {
    key: "posts",
    noun: "blog post",
    title: "Blog and insights",
    help: "Articles, industry updates and company news on the Blog page, each at its own address.",
    nameField: "title",
    slugFrom: "title",
    max: 500,
    roles: ["editor", "writer"],
    fields: [
      { key: "title", label: "Title", kind: "text", max: 140, required: true },
      {
        key: "category",
        label: "Kind",
        kind: "choice",
        options: [
          { value: "article", label: "Article" },
          { value: "news", label: "Company news" },
          { value: "announcement", label: "Announcement" },
          { value: "industry", label: "Industry update" },
        ],
      },
      { key: "summary", label: "Summary (shown in the list)", kind: "long", max: 300, required: true, rows: 3 },
      { key: "body", label: "Article", kind: "rich", max: 40000, required: true, rows: 18 },
      { key: "cover", label: "Cover picture", kind: "image" },
      { key: "video", label: "Video (YouTube or Vimeo link)", kind: "video" },
      { key: "author", label: "Author name", kind: "text", max: 80 },
      { key: "date", label: "Date shown", kind: "date", help: "Leave empty to use the day it is first shown." },
      { key: "sample", label: "Placeholder (not a real post)", kind: "flag", help: "Keeps it off the website. Untick only for real posts." },
      PUBLISHED,
    ],
  },
  {
    key: "jobs",
    noun: "job opening",
    title: "Job openings",
    help: "Jobs and internships on the Careers page. People apply on the job's page; applications appear below.",
    nameField: "title",
    slugFrom: "title",
    max: 100,
    roles: ["editor", "hiring"],
    fields: [
      { key: "title", label: "Job title", kind: "text", max: 100, required: true },
      {
        key: "type",
        label: "Type",
        kind: "choice",
        options: [
          { value: "full-time", label: "Full time" },
          { value: "part-time", label: "Part time" },
          { value: "internship", label: "Internship" },
          { value: "contract", label: "Contract" },
        ],
      },
      { key: "team", label: "Team", kind: "text", max: 60, placeholder: "Engineering" },
      { key: "location", label: "Location", kind: "text", max: 80, placeholder: "Remote, India" },
      { key: "experience", label: "Experience", kind: "text", max: 60, placeholder: "1 to 3 years" },
      { key: "pay", label: "Pay", kind: "text", max: 80, placeholder: "₹6 to 9 lakh a year" },
      { key: "summary", label: "Summary", kind: "long", max: 300, required: true, rows: 3 },
      { key: "body", label: "Role, requirements and benefits", kind: "rich", max: 20000, required: true, rows: 14 },
      { key: "closes", label: "Applications close on", kind: "date", help: "Leave empty to keep it open until you hide it." },
      { key: "open", label: "Taking applications", kind: "flag", help: "Off shows the job without the form." },
      { key: "sample", label: "Placeholder (not a real opening)", kind: "flag", help: "Keeps it off the website, and it never takes applications. Untick only for real jobs." },
      PUBLISHED,
    ],
  },
  {
    key: "clients",
    noun: "client or partner",
    title: "Clients and partners",
    help: "Logos and short notes on the Clients page. Add only organisations that agreed to be named.",
    nameField: "name",
    max: 200,
    roles: ["editor"],
    fields: [
      { key: "name", label: "Name", kind: "text", max: 100, required: true },
      {
        key: "kind",
        label: "Relationship",
        kind: "choice",
        options: [
          { value: "client", label: "Client" },
          { value: "partner", label: "Business partner" },
          { value: "alliance", label: "Strategic alliance" },
          { value: "collaboration", label: "Collaboration" },
        ],
      },
      { key: "logo", label: "Logo", kind: "image" },
      { key: "url", label: "Their website", kind: "link", placeholder: "https://example.com" },
      { key: "blurb", label: "What you do together", kind: "long", max: 400, rows: 3 },
      { key: "sample", label: "Placeholder (not a real client or partner)", kind: "flag", help: "Keeps it off the website. Untick only for real clients and partners." },
      PUBLISHED,
    ],
  },
  {
    key: "testimonials",
    noun: "testimonial",
    title: "Testimonials and reviews",
    help: "Customer feedback and success stories. Use real quotes, with the person's permission.",
    nameField: "name",
    max: 200,
    roles: ["editor"],
    fields: [
      { key: "name", label: "Person's name", kind: "text", max: 80, required: true },
      { key: "role", label: "Their role", kind: "text", max: 80 },
      { key: "company", label: "Company", kind: "text", max: 100 },
      { key: "quote", label: "What they said", kind: "long", max: 800, required: true, rows: 4 },
      { key: "rating", label: "Rating", kind: "rating", help: "Optional, out of 5." },
      { key: "story", label: "Success story (optional, longer)", kind: "rich", max: 8000, rows: 8 },
      { key: "photo", label: "Photo or company logo", kind: "image" },
      { key: "featured", label: "Show on the home page", kind: "flag" },
      { key: "sample", label: "Placeholder (not a real customer)", kind: "flag", help: "Keeps it off the website. Untick only for real reviews." },
      PUBLISHED,
    ],
  },
  {
    key: "faqs",
    noun: "question",
    title: "FAQs",
    help: "Questions and answers on the FAQ page. Those marked for the home page show there too.",
    nameField: "question",
    max: 200,
    roles: ["editor"],
    fields: [
      { key: "question", label: "Question", kind: "text", max: 200, required: true },
      { key: "answer", label: "Answer", kind: "rich", max: 4000, required: true, rows: 6 },
      { key: "category", label: "Topic", kind: "text", max: 40, placeholder: "Billing" },
      { key: "home", label: "Show on the home page", kind: "flag" },
      PUBLISHED,
    ],
  },
  {
    key: "team",
    noun: "team member",
    title: "Team",
    help: "People shown on About us.",
    nameField: "name",
    max: 100,
    roles: ["editor"],
    fields: [
      { key: "name", label: "Name", kind: "text", max: 80, required: true },
      { key: "role", label: "Role", kind: "text", max: 80, required: true },
      { key: "bio", label: "Short bio", kind: "long", max: 500, rows: 3 },
      { key: "photo", label: "Photo", kind: "image" },
      { key: "linkedin", label: "LinkedIn", kind: "link", placeholder: "https://www.linkedin.com/in/…" },
      PUBLISHED,
    ],
  },
  {
    key: "milestones",
    noun: "milestone",
    title: "Journey and achievements",
    help: "Dated steps and achievements on About us, newest first.",
    nameField: "title",
    max: 100,
    roles: ["editor"],
    fields: [
      { key: "when", label: "When", kind: "text", max: 40, required: true, placeholder: "December 2026" },
      { key: "title", label: "What happened", kind: "text", max: 120, required: true },
      { key: "text", label: "More detail", kind: "long", max: 500, rows: 3 },
      { key: "achievement", label: "Mark as an achievement", kind: "flag" },
      PUBLISHED,
    ],
  },
];

export function collectionSpec(key: string): CollectionSpec | undefined {
  return COLLECTIONS.find((spec) => spec.key === key);
}

/** The pages with an editable heading, intro and banner. */
export const PAGE_KEYS = ["home", "about", "services", "blog", "careers", "contact", "clients", "testimonials", "faq"] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

export const PAGE_LABELS: Record<PageKey, string> = {
  home: "Home",
  about: "About us",
  services: "Services and products",
  blog: "Blog",
  careers: "Careers",
  contact: "Contact us",
  clients: "Clients and partners",
  testimonials: "Testimonials",
  faq: "FAQs",
};

export const PAGE_PATHS: Record<PageKey, string> = {
  home: "/",
  about: "/about",
  services: "/services",
  blog: "/blog",
  careers: "/careers",
  contact: "/contact",
  clients: "/clients",
  testimonials: "/testimonials",
  faq: "/faq",
};

/** Who may change each page's heading (besides the admin). */
export const PAGE_ROLES: Record<PageKey, SiteRole[]> = {
  home: ["editor"],
  about: ["editor"],
  services: ["editor"],
  blog: ["editor", "writer"],
  careers: ["editor", "hiring"],
  contact: ["editor"],
  clients: ["editor"],
  testimonials: ["editor"],
  faq: ["editor"],
};

/** Every page's header. Extra fields per page are in PAGE_EXTRA. */
export const PAGE_FIELDS: FieldSpec[] = [
  { key: "title", label: "Heading", kind: "text", max: 140, required: true },
  { key: "intro", label: "Introduction", kind: "long", max: 600, rows: 3 },
  { key: "banner", label: "Banner picture", kind: "image", help: "Wide pictures look best (about 1600 × 600)." },
  { key: "description", label: "Search engine description", kind: "text", max: 160, help: "Shown by Google under the page's name." },
];

export const PAGE_EXTRA: Partial<Record<PageKey, FieldSpec[]>> = {
  home: [
    { key: "announcement", label: "Announcement bar", kind: "text", max: 140, help: "A one-line notice above the home page. Leave empty for none." },
    { key: "announcementHref", label: "Announcement link", kind: "link", placeholder: "/blog/our-news" },
    { key: "usps", label: "Why choose us (one per line)", kind: "lines", max: 6, maxEach: 120 },
    { key: "vision", label: "Company line on the home page", kind: "long", max: 280, rows: 2, help: "A short line under the product picture. Leave empty to use the About page vision." },
  ],
  about: [
    { key: "introduction", label: "Company introduction", kind: "rich", max: 4000, rows: 6 },
    { key: "story", label: "Our story and journey", kind: "rich", max: 8000, rows: 8 },
    { key: "mission", label: "Mission", kind: "long", max: 600, rows: 3 },
    { key: "vision", label: "Vision", kind: "long", max: 600, rows: 3 },
    { key: "values", label: "Core values (one per line)", kind: "lines", max: 8, maxEach: 120 },
    { key: "usp", label: "Why teams choose Mayfly", kind: "rich", max: 4000, rows: 6 },
    { key: "approach", label: "Business approach", kind: "rich", max: 4000, rows: 6 },
    { key: "future", label: "Future goals and commitment", kind: "rich", max: 4000, rows: 6 },
    { key: "video", label: "Video (YouTube or Vimeo link)", kind: "video" },
  ],
  careers: [
    { key: "culture", label: "Working with us", kind: "rich", max: 6000, rows: 6 },
    { key: "hiring", label: "How we hire (one step per line)", kind: "lines", max: 5, maxEach: 200, help: "Write each step as Name: what happens. Leave empty to hide this section." },
  ],
  contact: [
    { key: "salesEmail", label: "Enquiries email", kind: "email" },
    { key: "supportEmail", label: "Customer support email", kind: "email" },
    { key: "phone", label: "Phone (shown as typed)", kind: "text", max: 40 },
    { key: "address", label: "Business address", kind: "long", max: 400, rows: 3 },
    { key: "hours", label: "Support hours", kind: "text", max: 120, placeholder: "Monday to Friday, 10 am to 6 pm IST" },
    { key: "mapLink", label: "Map link", kind: "link", placeholder: "https://maps.google.com/…" },
  ],
};

export type LegalKey = "privacy" | "terms";
export const LEGAL_KEYS: LegalKey[] = ["privacy", "terms"];
export const LEGAL_LABELS: Record<LegalKey, string> = { privacy: "Privacy Policy", terms: "Terms of Service" };
export const LEGAL_FIELDS: FieldSpec[] = [
  { key: "title", label: "Heading", kind: "text", max: 100, required: true },
  { key: "body", label: "Text", kind: "rich", max: 60000, required: true, rows: 24 },
  { key: "effective", label: "Effective from", kind: "date" },
  { key: "reviewed", label: "A lawyer has reviewed this text", kind: "flag", help: "It can't be shown on the website until this is ticked." },
  PUBLISHED,
];

export type Item = Record<string, unknown> & { id: string; slug?: string; createdAt: string; updatedAt: string; publishedAt?: string };

export type MediaItem = { file: string; name: string; type: string; size: number; alt: string; uploadedAt: string; by: string };

export type ApplicationStatus = "new" | "reviewing" | "shortlisted" | "interview" | "offer" | "hired" | "hold" | "rejected";
export const APPLICATION_STATUSES: { value: ApplicationStatus; label: string }[] = [
  { value: "new", label: "New" },
  { value: "reviewing", label: "Reviewing" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer made" },
  { value: "hired", label: "Hired" },
  { value: "hold", label: "On hold" },
  { value: "rejected", label: "Not this time" },
];

export type InterviewOutcome = "passed" | "failed" | "missed";
export const INTERVIEW_OUTCOMES: { value: InterviewOutcome; label: string }[] = [
  { value: "passed", label: "Went well" },
  { value: "failed", label: "Not a match" },
  { value: "missed", label: "Didn't happen" },
];
export type Interview = {
  id: string;
  /** "Round 1: technical", in the admin's words. */
  round: string;
  at: string;
  with: string;
  /** A meeting link or a place. */
  where: string;
  outcome?: InterviewOutcome;
  /** What happened to the email about it, when one was asked for. */
  emailed?: { at: string; error?: string };
};
export const MAX_INTERVIEWS = 20;

export type JobApplication = {
  id: string;
  jobId: string;
  jobTitle: string;
  name: string;
  email: string;
  phone: string;
  link: string;
  note: string;
  resume?: { file: string; name: string; size: number };
  createdAt: string;
  status: ApplicationStatus;
  /** What happened to the confirmation email. No error means the mail service took it, not that it was delivered. */
  confirmation?: { at: string; error?: string };
  /** Soonest first. */
  interviews?: Interview[];
  /** What the team wrote about them, oldest first. Never shown to the applicant. */
  feedback?: FeedbackNote[];
  /** The email saying they weren't chosen, when one was asked for, with the reason it gave. */
  rejection?: { at: string; reason?: string; error?: string };
};
export type FeedbackNote = { id: string; at: string; who: string; text: string };
export const MAX_FEEDBACK_NOTES = 50;
export const MAX_FEEDBACK_TEXT = 2000;
export const MAX_REJECTION_REASON = 1000;

export type StaffMember = { userId: string; role: SiteRole; addedAt: string };
export type SiteLogEntry = { at: string; who: string; what: string };

export type SiteContent = {
  pages: Record<PageKey, Record<string, unknown>>;
  legal: Record<LegalKey, Record<string, unknown>>;
  services: Item[];
  posts: Item[];
  jobs: Item[];
  clients: Item[];
  testimonials: Item[];
  faqs: Item[];
  team: Item[];
  milestones: Item[];
  media: MediaItem[];
  applications: JobApplication[];
  staff: StaffMember[];
  log: SiteLogEntry[];
  /** Sample sets already added once (e.g. "clients"), so deleting every sample doesn't bring them back. */
  samples: string[];
};

export const MAX_MEDIA = 500;
export const MAX_APPLICATIONS = 2000;
export const MAX_LOG = 300;

// ---------- Checking values ----------

/** Control characters out (new lines kept when asked), spaces trimmed. */
export function cleanText(value: unknown, max: number, keepLines = false) {
  if (typeof value !== "string") return "";
  const stripped = keepLines
    ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    : value.replace(/[\u0000-\u001F\u007F]/g, " ");
  return stripped.trim().slice(0, max);
}

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
export const MEDIA_FILE = /^[a-f0-9]{24}\.(png|jpg|gif|webp)$/;

/**
 * A link editors may use: https or http addresses, mailto: and tel:, or an address on this site ("/about", "#faq").
 * javascript:, data: and other schemes are refused, as are "//other.site" links that only look local.
 */
export function safeHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const href = value.trim();
  if (!href || href.length > 500 || /[\s<>"'`\\]/.test(href)) return null;
  if (href.startsWith("/")) return href.startsWith("//") ? null : href;
  if (href.startsWith("#")) return href;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(href)) return href;
  if (/^tel:\+?[0-9 ()-]{3,30}$/i.test(href)) return href;
  try {
    const url = new URL(href);
    if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".")) return url.toString();
  } catch {
    return null;
  }
  return null;
}

export type Video = { provider: "youtube" | "vimeo"; id: string };

/** A YouTube or Vimeo address as a video to embed, or null. Other sites can't be embedded. */
export function parseVideo(value: unknown): Video | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.replace(/^www\.|^m\./, "");
  const yt = /^[A-Za-z0-9_-]{11}$/;
  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    return yt.test(id) ? { provider: "youtube", id } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const fromQuery = url.searchParams.get("v");
    if (fromQuery && yt.test(fromQuery)) return { provider: "youtube", id: fromQuery };
    const match = url.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/);
    return match ? { provider: "youtube", id: match[1] } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const match = url.pathname.match(/^\/(?:video\/)?(\d{5,12})(?:\/|$)/);
    return match ? { provider: "vimeo", id: match[1] } : null;
  }
  return null;
}

export function videoEmbedUrl(video: Video) {
  return video.provider === "youtube" ? `https://www.youtube-nocookie.com/embed/${video.id}` : `https://player.vimeo.com/video/${video.id}?dnt=1`;
}

export function videoLink(video: Video) {
  return video.provider === "youtube" ? `https://www.youtube.com/watch?v=${video.id}` : `https://vimeo.com/${video.id}`;
}

export function slugify(value: string) {
  const slug = value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70)
    .replace(/-+$/g, "");
  return slug || "item";
}

type Checked = { ok: true; value: unknown } | { ok: false; error: string };

/** One field's value, cleaned, or why it can't be saved. Empty optional fields come back as undefined. */
export function checkField(spec: FieldSpec, raw: unknown, mediaFiles?: Set<string>): Checked {
  const empty = raw === undefined || raw === null || (typeof raw === "string" && !raw.trim());
  const required = "required" in spec && spec.required;
  if (empty && spec.kind !== "flag") {
    return required ? { ok: false, error: `${spec.label} is needed.` } : { ok: true, value: undefined };
  }
  switch (spec.kind) {
    case "text": {
      const value = cleanText(raw, 100000).replace(/\s+/g, " ");
      if (value.length > spec.max) return { ok: false, error: `Keep ${spec.label.toLowerCase()} under ${spec.max} characters.` };
      return { ok: true, value };
    }
    case "long":
    case "rich": {
      const value = cleanText(raw, 1000000, true).replace(/\n{4,}/g, "\n\n\n");
      if (value.length > spec.max) {
        return { ok: false, error: `Keep ${spec.label.toLowerCase()} under ${spec.max.toLocaleString("en-IN")} characters.` };
      }
      return { ok: true, value };
    }
    case "choice": {
      const value = typeof raw === "string" ? raw : "";
      return spec.options.some((option) => option.value === value) ? { ok: true, value } : { ok: false, error: `Pick one of the choices for ${spec.label.toLowerCase()}.` };
    }
    case "flag":
      return { ok: true, value: raw === true };
    case "image": {
      const value = typeof raw === "string" ? raw.trim() : "";
      if (/^\/blog\/[a-z0-9-]+\.(?:png|jpg|webp)$/.test(value)) return { ok: true, value };
      if (!MEDIA_FILE.test(value)) return { ok: false, error: `${spec.label}: choose a picture from the media library.` };
      if (mediaFiles && !mediaFiles.has(value)) return { ok: false, error: `${spec.label}: that picture isn't in the media library any more.` };
      return { ok: true, value };
    }
    case "link": {
      const value = safeHref(raw);
      return value ? { ok: true, value } : { ok: false, error: `${spec.label}: use a web address starting with https://, or a page here starting with /.` };
    }
    case "video": {
      const video = parseVideo(raw);
      return video ? { ok: true, value: videoLink(video) } : { ok: false, error: `${spec.label}: paste a YouTube or Vimeo link.` };
    }
    case "email": {
      const value = cleanText(raw, 200);
      return EMAIL.test(value) ? { ok: true, value } : { ok: false, error: `${spec.label}: enter an address like name@example.com.` };
    }
    case "date": {
      const value = typeof raw === "string" ? raw.trim() : "";
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
        ? { ok: true, value }
        : { ok: false, error: `${spec.label}: pick a date.` };
    }
    case "rating": {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 1 && value <= 5 ? { ok: true, value } : { ok: false, error: "A rating is a whole number from 1 to 5." };
    }
    case "lines": {
      const list = (Array.isArray(raw) ? raw : String(raw).split("\n")).map((line) => cleanText(line, 100000).replace(/\s+/g, " ")).filter(Boolean);
      if (list.length > spec.max) return { ok: false, error: `${spec.label}: at most ${spec.max} lines.` };
      if (list.some((line) => line.length > spec.maxEach)) return { ok: false, error: `${spec.label}: keep each line under ${spec.maxEach} characters.` };
      return { ok: true, value: list.length ? list : undefined };
    }
  }
}

/** Every field of a form, cleaned, or the first problem (with the field's key). */
export function checkFields(fields: FieldSpec[], raw: unknown, mediaFiles?: Set<string>) {
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const value: Record<string, unknown> = {};
  for (const spec of fields) {
    const checked = checkField(spec, body[spec.key], mediaFiles);
    if (!checked.ok) return { ok: false as const, field: spec.key, error: checked.error };
    if (checked.value !== undefined) value[spec.key] = checked.value;
  }
  return { ok: true as const, value };
}

/** The fields an editor fills in for a page. Careers starts with its jobs, so it has no heading or introduction. */
export function pageFields(key: PageKey): FieldSpec[] {
  const common = key === "careers" ? PAGE_FIELDS.filter((field) => field.key !== "title" && field.key !== "intro") : PAGE_FIELDS;
  return [...common, ...(PAGE_EXTRA[key] ?? [])];
}

// ---------- Starting content ----------

/** The first "Why choose us" line, before it also said what comes after the free project. */
const OLD_FREE_USP = "Free for one project, no card";

/**
 * What a new site starts with: Mayfly's own words from the home page and docs, so nothing about clients, people or
 * results is made up. Lists of clients, testimonials, team and achievements start empty for the admin to fill in.
 */
export function defaultPages(): Record<PageKey, Record<string, unknown>> {
  return {
    home: {
      title: "A preview for every pull request. It sleeps when nobody's looking.",
      intro: "Mayfly builds a preview of each pull request, puts it to sleep when nobody visits, and wakes it on the next visit. You pay only for the hours a preview is awake.",
      description: "Pull request previews that sleep when idle, wake on visit, and clean up when the PR closes.",
      usps: [`${OLD_FREE_USP}, then from ₹1.50 per awake hour`, "For teams on GitHub", "Uses your Dockerfile, or writes one"],
      vision: "Let everyone on a team see a change working before it ships, without paying for servers that sit idle.",
    },
    about: {
      title: "About Mayfly",
      intro: "Mayfly gives every pull request its own live preview, so the people who review work can click through it instead of reading code.",
      description: "Who Mayfly is, what the company builds, and how preview environments work.",
      introduction:
        "Mayfly is a software company that builds preview environments for teams on GitHub. The work sits in developer tools and software delivery: each pull request gets a running copy of the change, with its own link posted on the pull request.\n\nThe core business is that preview. Reviewers, designers and testers open the link and click through the change. The preview sleeps when nobody visits, wakes on the next visit, and is removed when the pull request is merged or closed. Teams pay only for the hours a preview is awake. Mayfly also helps teams connect repositories and get their first previews running.",
      story:
        "Reviewing a change is easier when you can open it. A pull request describes the work, but the people who approve it often cannot click through the running page. A screenshot misses behaviour, and a shared staging server mixes several changes together.\n\nMayfly was built around that review. Each pull request becomes a live preview with its own link. The same link stays on the pull request when new commits are pushed.\n\nThe next step was cost. A preview that keeps running after everyone has finished looking still uses a server. Mayfly puts the preview to sleep when nobody has visited for a while, wakes it on the next visit, and removes it when the pull request closes. Sleeping time is not billed.",
      mission: "Let everyone on a team see a change working before it ships, without paying for servers that sit idle.",
      vision: "A preview for every pull request, that costs nothing while it sleeps.",
      values: [
        "See the change running before it ships",
        "Pay only while a preview is awake",
        "A sleeping preview costs nothing",
        "Use the repository Dockerfile, or write one for common apps",
        "Remove the preview when the pull request closes",
        "Keep previews private to the signed-in team",
      ],
      usp:
        "Mayfly is for teams that want every pull request to have its own preview, without paying for a server that sits idle.\n\nThe difference is the sleep and wake cycle. The link stays the same. A sleeping preview costs nothing. While someone is looking, billing is by the second. Mayfly uses the Dockerfile in the repository, or writes one for common web apps that do not have one. Reviewers can pin feedback on the page itself. The Sandbox plan is free for one project, with no card needed.",
      approach:
        "Mayfly works from the pull request. The pull request opens, Mayfly builds the preview, and one link is posted on the pull request. Reviewers open that link. When nobody has visited for a while, the preview sleeps. The next visit wakes it. When the pull request is merged or closed, the preview is removed.\n\nThe approach is built around the people who review work. Designers and testers should be able to click the change, not only read the diff. Quality means using the repository's own Dockerfile when it has one, and keeping a preview private to the signed-in team unless someone creates a share link.\n\nThe useful improvement is practical: a preview that stops when nobody is looking, and a bill that follows the hours someone is looking.",
      future:
        "Mayfly's aim is a preview for every pull request, with a bill that follows the hours someone is looking. The commitment to customers is straightforward. Sleeping time is not charged. Prices stay in Indian rupees. Setup help is available when a team wants it.\n\nProduct work continues on making a preview easy to start, safe to share with a reviewer, and simple to remove when the work is done.",
    },
    services: {
      title: "Services and products",
      intro: "Preview environments for pull requests, and the help to set them up.",
      description: "What Mayfly offers: pull request previews that sleep when idle, plus setup help.",
    },
    blog: {
      title: "Blog and insights",
      intro: "Product news, how-tos and notes on shipping software with previews.",
      description: "Articles, updates and company news from the Mayfly team.",
    },
    careers: {
      title: "Help teams see their work before it ships",
      intro: "See the current job openings and internships at Mayfly, and apply online.",
      description: "Job openings and internships at Mayfly.",
      hiring: [...HIRING_STEPS],
    },
    contact: {
      title: "Contact us",
      intro: "Want Mayfly for your team, a price for many repositories, or help with a preview that won't start? Tell us and we'll reply by email.",
      description: "Write to the Mayfly team about a pilot, pricing or a problem, and we'll reply by email.",
    },
    clients: {
      title: "Clients and partners",
      intro: "The teams and organisations we work with.",
      description: "Mayfly's clients, partners and collaborations.",
    },
    testimonials: {
      title: "What our customers say",
      intro: "Feedback and success stories from teams using Mayfly.",
      description: "Customer reviews and success stories.",
    },
    faq: {
      title: "Frequently asked questions",
      intro: "Quick answers about previews, pricing and getting started. Can't find yours? Contact us.",
      description: "Answers to common questions about Mayfly.",
    },
  };
}

const NOW = "2026-12-16T00:00:00.000Z";
function seed(id: string, fields: Record<string, unknown>): Item {
  return { id, createdAt: NOW, updatedAt: NOW, publishedAt: NOW, published: true, ...fields };
}

/** The home page's FAQ as it was written before the website could be edited. */
export function defaultFaqs(): Item[] {
  return [
    seed("faq-which", {
      question: "Which pull requests get a preview?",
      answer: "Pull requests on the repositories an admin has allowed. Pull requests from forks don't, to keep the server safe.",
      category: "Previews",
      home: true,
    }),
    seed("faq-how-long", {
      question: "How long does a preview stay up?",
      answer: "Until the pull request is merged or closed, or its lifetime runs out. Admins choose the lifetime for each repository, and a `keep-preview` label keeps one open.",
      category: "Previews",
      home: true,
    }),
    seed("faq-cost", {
      question: "What does it cost?",
      answer: "Only the time a preview is awake, from ₹1.50 an hour (Small ₹1.50, Standard ₹3, Large ₹6), billed by the second. Asleep previews are free, and the Sandbox includes 30 awake hours a month (see [Pricing](/pricing)).",
      category: "Billing",
      home: true,
    }),
    seed("faq-private", {
      question: "Can I keep previews private?",
      answer: "Yes. Previews open only for your signed-in team and Mayfly's admins, and you can make a share link for an outside reviewer.",
      category: "Previews",
      home: true,
    }),
    seed("faq-try", {
      question: "Where can I try it?",
      answer: "[Create an account](/signin?tab=signup) and connect a GitHub repository. Once we approve it, your next pull request gets its own preview link. The Sandbox plan is free for one project, with no card needed.",
      category: "Getting started",
      home: true,
    }),
    seed("faq-asleep", {
      question: "When does a preview fall asleep?",
      answer: "When nobody has visited for a while. The link stays the same, the next visit wakes it, and time asleep is not billed.",
      category: "Previews",
    }),
    seed("faq-link", {
      question: "Where do I find the preview link?",
      answer: "Mayfly posts one comment on the pull request and keeps that same link up to date when new commits are pushed.",
      category: "Previews",
    }),
    seed("faq-closed", {
      question: "What happens when the pull request is merged or closed?",
      answer: "The preview is removed. Nothing is left running.",
      category: "Previews",
    }),
    seed("faq-docker", {
      question: "Do I need a Dockerfile?",
      answer: "No. Mayfly uses the Dockerfile in your repository if there is one, and writes one for common web apps that don't have one.",
      category: "Getting started",
    }),
    seed("faq-sizes", {
      question: "What preview sizes are there?",
      answer: "Small is ₹1.50 an awake hour, Standard is ₹3, and Large is ₹6. You pay only while a preview is awake, by the second (see [Pricing](/pricing)).",
      category: "Billing",
    }),
    seed("faq-limit", {
      question: "Can I cap what I spend?",
      answer: "Yes. Set a monthly spending limit on [Billing](/billing). When that month's spend is reached, previews stay asleep until the limit resets or you raise it.",
      category: "Billing",
    }),
    seed("faq-promo", {
      question: "How do promo codes work?",
      answer: "Sign in and enter the code when you add credit. A percent code lowers what you pay. A credit code adds rupees to your balance with no payment. Each account can use a code once.",
      category: "Billing",
    }),
  ];
}

/**
 * Sample testimonials so the page isn't empty while real reviews are collected. Every name and company is made up
 * and marked `sample`: the website labels them "Sample", leaves them out of the average rating and never puts them on
 * the home page. Replace or delete them in Admin → Website → Testimonials.
 */
export function defaultTestimonials(): Item[] {
  return [
    seed("sample-1", {
      name: "Asha Raman",
      role: "Engineering lead",
      company: "Cedar Labs (sample)",
      quote: "Our reviewers open the preview link straight from the pull request. We stopped scheduling walkthrough calls just to show a change.",
      rating: 5,
      sample: true,
      story:
        "## Sample success story\n\nThis is sample text to show how a longer story looks. Replace it with a real customer's story, with their permission.\n\n- **The problem:** reviewers waited for a shared staging server\n- **What changed:** every pull request got its own preview\n- **The result:** faster reviews and fewer surprises after release",
    }),
    seed("sample-2", {
      name: "Rohan Mehta",
      role: "Product designer",
      company: "Sample Studio",
      quote: "I can check spacing and copy on a real page before anything is merged, and pin feedback right where it belongs.",
      rating: 5,
      sample: true,
    }),
    seed("sample-3", {
      name: "Meera Iyer",
      role: "QA engineer",
      company: "Harbor Retail (sample)",
      quote: "Testing each change on its own preview means bugs are found before they reach staging.",
      rating: 4,
      sample: true,
    }),
    seed("sample-4", {
      name: "Vikram Shah",
      role: "Founder",
      company: "Placeholder Apps",
      quote: "Paying only for the hours a preview is awake keeps our bill small.",
      rating: 4,
      sample: true,
    }),
  ];
}

/**
 * Sample clients and partners so the page isn't empty while real ones are added. Every name is made up and marked
 * `sample`: the website labels them "Sample" and never puts them on the home page. Replace or delete them in
 * Admin → Website → Clients and partners.
 */
export function defaultClients(): Item[] {
  return [
    seed("sample-client-1", {
      name: "Example Labs (sample)",
      kind: "client",
      blurb: "Sample entry: a product team that reviews every pull request on its own preview. Replace it with a real client, with their permission.",
      sample: true,
    }),
    seed("sample-client-2", {
      name: "Demo Retail (sample)",
      kind: "client",
      blurb: "Sample entry: an online shop whose testers check each change before it reaches staging.",
      sample: true,
    }),
    seed("sample-client-3", {
      name: "Placeholder Apps (sample)",
      kind: "client",
      blurb: "Sample entry: a small startup that pays only for the hours its previews are awake.",
      sample: true,
    }),
    seed("sample-partner-1", {
      name: "Sample Studio",
      kind: "partner",
      blurb: "Sample entry: a design agency that shares preview links with its customers for sign-off.",
      sample: true,
    }),
    seed("sample-partner-2", {
      name: "Example Cloud (sample)",
      kind: "alliance",
      blurb: "Sample entry: a hosting partner. Replace it with a real alliance once it is agreed.",
      sample: true,
    }),
    seed("sample-partner-3", {
      name: "Demo Dev Community (sample)",
      kind: "collaboration",
      blurb: "Sample entry: a developer community that runs workshops on pull request previews.",
      sample: true,
    }),
  ];
}

/** Articles with cover pictures in public/blog. Added once, and kept if an editor has not removed them. */
export function illustratedPosts(): Item[] {
  return [
    seed("post-awake-hours", {
      slug: "what-an-awake-hour-costs",
      title: "What an awake hour costs",
      category: "article",
      summary: "Mayfly bills the time a preview is actually open. Here is how an awake hour is counted, and why a sleeping preview stays at ₹0.",
      cover: "/blog/awake-hours.jpg",
      body: [
        "A preview that nobody is looking at should not cost anything. Mayfly stops it when nobody has visited for a while, and the clock stops with it.",
        "![A clock, an hourglass and a sun, for the time a preview is awake](/blog/awake-hours.jpg)",
        "## What you pay for",
        "Paid plans are priced in Indian rupees and billed by the second while a preview is awake. The Sandbox plan includes 30 awake hours a month on one project, with no card.",
        "- Small is ₹1.50 an awake hour\n- Standard is ₹3 an awake hour\n- Large is ₹6 an awake hour",
        "A preview that is asleep is ₹0, even if the pull request stays open for days. See the worked example on [Pricing](/pricing).",
        "## What starts the clock",
        "The clock runs while the preview is built and while someone has it open. A new visit after it has slept starts it again, and the billing starts with it. Merge or close the pull request and the preview is removed.",
      ].join("\n\n"),
      author: "Mayfly team",
      date: "2026-12-14",
    }),
    seed("post-review-the-page", {
      slug: "review-the-page-not-the-diff",
      title: "Review the page, not the diff",
      category: "industry",
      summary: "Designers, testers and managers can click through a change on its own link, and pin a comment on the exact spot that looks wrong.",
      cover: "/blog/review-the-page.jpg",
      body: [
        "A diff tells you which lines changed. It does not tell you whether the button is too close to the edge, or whether the form still makes sense on a phone.",
        "![Two people reviewing a website on a laptop](/blog/review-the-page.jpg)",
        "## One link on the pull request",
        "Mayfly posts one comment on the pull request and keeps that same link up to date. Anyone on the team opens it and sees the branch running.",
        "- Reviewers click through the flow instead of guessing from a screenshot\n- Feedback pins sit on the part of the page they are about\n- The preview uses your Dockerfile, or Mayfly writes one for common web apps",
        "When the pull request is merged or closed, the preview is deleted. Nothing is left running.",
      ].join("\n\n"),
      author: "Mayfly team",
      date: "2026-12-12",
    }),
    seed("post-asleep", {
      slug: "how-a-preview-falls-asleep",
      title: "How a preview falls asleep",
      category: "article",
      summary: "When nobody has visited for a while, Mayfly stops the preview. The link stays, and the next visit wakes it in a few seconds.",
      cover: "/blog/preview-asleep.jpg",
      body: [
        "Most of a pull request's life is waiting. Someone opens it in the morning, a reviewer looks in the afternoon, and it sits there overnight. Keeping a server on for all of that is what makes preview environments expensive.",
        "![A quiet server with one light still on](/blog/preview-asleep.jpg)",
        "## Asleep",
        "When nobody has visited for a while, Mayfly stops the preview. The link on the pull request stays the same. Nothing is running and nothing is billed.",
        "## Awake again",
        "The next person who opens the link starts it again. They see the latest commit on that branch, usually within a few seconds.",
        "- A new push builds again and updates the same link\n- A sleeping preview keeps its address\n- Merge or close the pull request and the preview is removed",
      ].join("\n\n"),
      author: "Mayfly team",
      date: "2026-12-11",
    }),
  ];
}

/** Short articles without a cover picture. They began as placeholders; see `withArticles` for content saved then. */
function shortPosts(): Item[] {
  return [
    seed("sample-post-1", {
      slug: "how-a-preview-sleeps-and-wakes",
      title: "How a preview falls asleep and wakes up",
      category: "article",
      summary: "What happens to a preview when nobody is looking, in short.",
      body: "## Asleep is free\n\nWhen nobody has opened a preview for a while, Mayfly stops it. Nothing runs and nothing is billed.\n\n## Waking up\n\nThe next visit starts it again, usually in a few seconds, so reviewers see the latest commit.\n\n- Builds happen when a pull request opens or changes\n- Sleeping previews keep their link\n- Merged or closed pull requests lose their preview",
      author: "Mayfly team",
      date: "2026-12-10",
    }),
    seed("sample-post-2", {
      slug: "reviewing-design-changes",
      title: "Reviewing design changes on a real page",
      category: "industry",
      summary: "Why designers and testers like clicking through a change instead of reading a diff.",
      body: "Screenshots miss hover states, phone layouts and slow networks. A live preview shows all of them, and feedback pins put each comment on the exact spot that looks wrong.",
      author: "Mayfly team",
      date: "2026-12-05",
    }),
    seed("sample-post-3", {
      slug: "paying-in-rupees",
      title: "Paying in rupees with Razorpay",
      category: "news",
      summary: "Mayfly is priced in Indian rupees, and payments go through Razorpay.",
      body: "Plans are priced in Indian rupees and paid through Razorpay.\n\nPay as you go runs on credit you add in advance, and each awake second comes off that credit at the preview size's rate. Sleeping previews use none.\n\nEvery payment on Billing has a receipt.",
      author: "Mayfly team",
      date: "2026-12-01",
    }),
  ];
}

/** The posts a new website starts with. */
export function defaultPosts(): Item[] {
  return [...illustratedPosts(), ...shortPosts()];
}

/** Websites saved while the short articles were placeholders get the finished text. Posts an editor retitled are left alone. */
function withArticles(posts: Item[]): Item[] {
  const articles = new Map(shortPosts().map((post) => [post.id, post]));
  return posts.map((post) => {
    const article = articles.get(post.id);
    if (!article || post.sample !== true || !String(post.title).startsWith("Sample post:")) return post;
    return { ...post, ...article, createdAt: post.createdAt, updatedAt: post.updatedAt, publishedAt: post.publishedAt ?? article.publishedAt, published: post.published, sample: false };
  });
}

/**
 * Sample job openings so the Careers page isn't empty. Each is marked `sample`, labelled "Sample" on the website,
 * and never takes applications (the form is hidden and the server refuses them). Replace or delete them in
 * Admin → Website → Jobs.
 */
export function defaultJobs(): Item[] {
  return [
    seed("sample-job-1", {
      slug: "sample-full-stack-engineer",
      title: "Full-stack engineer (sample)",
      type: "full-time",
      team: "Engineering",
      location: "Remote, India",
      summary: "Sample opening, to show how a job looks. Not a real job: it doesn't take applications.",
      body: "*This is a sample opening. Replace it with a real job in Admin → Website → Jobs.*\n\n## What you'd do\n\n- Build the preview board and billing pages\n- Work on how previews are built, sleep and wake\n\n## What helps\n\n- TypeScript and React\n- Docker and Linux servers",
      open: false,
      sample: true,
    }),
    seed("sample-job-2", {
      slug: "sample-design-intern",
      title: "Product design intern (sample)",
      type: "internship",
      team: "Design",
      location: "Remote, India",
      summary: "Sample internship, to show how internships are listed. Not a real opening: it doesn't take applications.",
      body: "*This is a sample internship. Replace it with a real one in Admin → Website → Jobs.*\n\nHelp design the Mayfly website and app, test changes on live previews and write short guides.",
      open: false,
      sample: true,
    }),
  ];
}

/** The first Services text listed the same points as the tick list under it. */
const OLD_PREVIEWS_BODY =
  "Mayfly builds each pull request with your Dockerfile, or writes one for common apps, and runs it as a preview. Reviewers, designers and testers open the link and click through the change.\n\n- Previews sleep when nobody visits and wake on the next visit\n- Feedback pins let reviewers comment on the page itself\n- Previews are removed when the pull request is merged or closed";
const PREVIEWS_BODY =
  "Mayfly builds each pull request with your Dockerfile, or writes one for common apps, and runs it as a preview. Reviewers, designers and testers open the link, click through the change and pin feedback on the page itself.";
const SETUP_CTA = { ctaLabel: "Ask for setup help", ctaHref: "/contact?topic=setup" };
/** From the Enterprise plan in plans.ts, the only plan that lists setup help. */
const SETUP_PRICE_NOTE = "Included with Enterprise. On other plans, ask us.";
const OLD_PREVIEWS_FEATURES = ["A link on each pull request", "Sleeps when idle, wakes on visit", "Removed when the pull request closes"];
const PREVIEWS_FEATURES = [...OLD_PREVIEWS_FEATURES, "Free for one project: 30 awake hours a month, no card"];

export function defaultServices(): Item[] {
  return [
    seed("svc-previews", {
      slug: "pull-request-previews",
      name: "Pull request previews",
      summary: "A live preview of every pull request, with its own link posted on the pull request.",
      body: PREVIEWS_BODY,
      features: PREVIEWS_FEATURES,
      priceNote: "From ₹1.50 an awake hour",
      ctaLabel: "Start free",
      ctaHref: "/signin?tab=signup",
    }),
    seed("svc-setup", {
      slug: "setup-help",
      name: "Setup help for teams",
      summary: "We connect your repositories and get your first previews running.",
      body: "Tell us about your project and we'll help connect your GitHub repositories, choose preview sizes and set lifetime rules that fit how your team works.",
      features: ["Repository connection", "Preview sizes and lifetimes", "A walkthrough for your team"],
      priceNote: SETUP_PRICE_NOTE,
      ...SETUP_CTA,
    }),
  ];
}

/** Starting text for Privacy Policy and Terms of Service. Shown on the website until an editor replaces it. */
export function defaultLegal(): Record<LegalKey, Record<string, unknown>> {
  return {
    privacy: {
      title: "Privacy Policy",
      effective: "2026-12-20",
      reviewed: true,
      published: true,
      body: [
        "## Who we are",
        "Mayfly builds a preview of each pull request and runs it until that pull request closes. \"We\" and \"us\" mean the Mayfly team. Questions about this policy, or about your data, go through [Contact us](/contact).",
        "## What we collect",
        "- **Account.** Your name, email address and password, or, if you sign in with GitHub, your GitHub username and picture, or, with Google, the name, email address and picture on your Google account.\n- **Your work.** The repositories you connect, the pull requests we build, build logs, and how long each preview is awake.\n- **Payments.** The amount, date and status of each payment. Card and bank details are handled by Razorpay. We do not see or store the full card number.\n- **Messages.** What you send through Contact us, and job applications, including a CV you attach.\n- **Technical data.** A cookie that keeps you signed in, your theme choice in this browser, and server logs such as your IP address and the pages you open.",
        "## How we use it",
        "We use this information to run your previews, bill you for the time a preview is awake, keep the service secure, reply to you, and consider job applications. We do not sell personal data.",
        "## Who we share it with",
        "- **GitHub**, so we can read the repositories you connect and comment on pull requests.\n- **Razorpay**, to take payments.\n- **Google Analytics**, to count website visits and see which pages are read.\n- **The servers that run Mayfly**, which host the application, your previews and our records.",
        "We share data only as needed to run the service, or when the law requires it.",
        "## How long we keep it",
        "We keep account and preview records while your account is open. Payment records are kept for as long as Indian tax law requires. Messages and job applications are kept while we are dealing with them, then deleted. You can ask us to delete your account through [Contact us](/contact).",
        "## Your choices",
        "You can ask to see, correct or delete the personal data we hold, or to stop email we send you, through [Contact us](/contact). You can also disconnect a repository or close your account.",
        "## Cookies",
        "We use a cookie to keep you signed in. On the website we also use Google Analytics, which sets its own cookies, to count visits and see which pages people read. We do not use advertising cookies.",
        "## Changes",
        "When this policy changes, we post the new text on this page and update the date above.",
      ].join("\n\n"),
    },
    terms: {
      title: "Terms of Service",
      effective: "2026-12-16",
      reviewed: true,
      published: true,
      body: [
        "## Agreement",
        "These terms are the agreement between you and Mayfly. Creating an account, or using a preview, means you accept them. Questions go through [Contact us](/contact).",
        "## The service",
        "Mayfly builds pull requests from repositories you connect and runs each one as a preview. A preview sleeps when nobody is using it, wakes on the next visit, and is removed when its pull request is merged or closed, or when its lifetime ends.",
        "## Your account",
        "Keep your sign-in details private, and tell us if you think someone else has used your account. You are responsible for the people you invite to your team and for what they do with Mayfly.",
        "## Acceptable use",
        "Do not use Mayfly to break the law, attack other systems, mine cryptocurrency, host malware, or run anything other than previews of software you have the right to build.",
        "## Payment",
        "Prices are on the [Pricing](/pricing) page, in Indian rupees. The Sandbox plan is free for one project and does not need a card. Paid plans are charged for the time a preview is awake, by the second. A sleeping preview is not charged. If a charge looks wrong, write to us through [Contact us](/contact) and we will look into it.",
        "## Your code",
        "Your code and data stay yours. You give us permission to clone, build and run them only so we can provide the previews.",
        "## Availability",
        "We aim to keep Mayfly running, and we may pause it for maintenance or when a plan limit is reached. Previews already running are not stopped by a plan change. Mayfly is provided as it is available. To the extent the law allows, we are not liable for lost profits, or for what you choose to put in a preview.",
        "## Stopping",
        "You can stop using Mayfly at any time. We may pause or close an account that breaks these terms.",
        "## Law",
        "These terms are governed by the laws of India.",
        "## Contact",
        "Write to us through [Contact us](/contact).",
      ].join("\n\n"),
    },
  };
}

/** Starting text for "How we hire" on the Careers page: "Name: what happens". Edited in Admin → Website → Careers. */
const HIRING_STEPS = [
  "Apply online: Fill in a short form and upload your resume.",
  "A short call: We talk about the role, your work and your questions.",
  "A practical task: You work on a small task like the ones in the job.",
];

export function defaultSite(): SiteContent {
  return {
    pages: defaultPages(),
    legal: defaultLegal(),
    services: defaultServices(),
    posts: defaultPosts(),
    jobs: defaultJobs(),
    clients: defaultClients(),
    testimonials: defaultTestimonials(),
    faqs: defaultFaqs(),
    team: [],
    milestones: [],
    media: [],
    applications: [],
    staff: [],
    log: [],
    samples: ["clients", "posts", "jobs", "setup-cta", "setup-price", "hiring-steps"],
  };
}

// ---------- Reading saved content ----------

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const iso = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined);

function asItems(spec: CollectionSpec, raw: unknown, media: Set<string>): Item[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: Item[] = [];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const id = typeof r.id === "string" && ID.test(r.id) ? r.id : null;
    const createdAt = iso(r.createdAt);
    if (!id || !createdAt || ids.has(id)) continue;
    // Saved content went through checkFields when it was written; read it back the same way, leniently: a picture
    // that was deleted is simply dropped rather than losing the whole item.
    const value: Record<string, unknown> = {};
    let broken = false;
    for (const field of spec.fields) {
      const checked = checkField(field, r[field.key], media);
      if (checked.ok) {
        if (checked.value !== undefined) value[field.key] = checked.value;
      } else if ("required" in field && field.required) {
        broken = true;
      }
    }
    if (broken) continue;
    let slug: string | undefined;
    if (spec.slugFrom) {
      slug = typeof r.slug === "string" && /^[a-z0-9-]{1,80}$/.test(r.slug) ? r.slug : slugify(String(value[spec.slugFrom] ?? id));
      if (slugs.has(slug)) slug = `${slug}-${id.slice(0, 6).toLowerCase()}`;
      slugs.add(slug);
    }
    ids.add(id);
    items.push({ ...value, id, ...(slug ? { slug } : {}), createdAt, updatedAt: iso(r.updatedAt) ?? createdAt, ...(iso(r.publishedAt) ? { publishedAt: iso(r.publishedAt) } : {}) });
    if (items.length >= spec.max) break;
  }
  return items;
}

function asFieldsRecord(fields: FieldSpec[], raw: unknown, fallback: Record<string, unknown>, media: Set<string>) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const r = raw as Record<string, unknown>;
  const value: Record<string, unknown> = {};
  for (const field of fields) {
    const checked = checkField(field, r[field.key], media);
    if (checked.ok && checked.value !== undefined) value[field.key] = checked.value;
    else if (!checked.ok && "required" in field && field.required) value[field.key] = fallback[field.key];
  }
  if (iso(r.updatedAt)) value.updatedAt = r.updatedAt;
  return value;
}

function asMedia(raw: unknown): MediaItem[] {
  if (!Array.isArray(raw)) return [];
  const list: MediaItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const m = entry as Record<string, unknown>;
    if (typeof m.file !== "string" || !MEDIA_FILE.test(m.file) || seen.has(m.file)) continue;
    const size = Number(m.size);
    if (!Number.isFinite(size) || size <= 0) continue;
    seen.add(m.file);
    list.push({
      file: m.file,
      name: cleanText(m.name, 120) || m.file,
      type: cleanText(m.type, 40),
      size,
      alt: cleanText(m.alt, 200),
      uploadedAt: iso(m.uploadedAt) ?? NOW,
      by: cleanText(m.by, 120),
    });
    if (list.length >= MAX_MEDIA) break;
  }
  return list;
}

function asInterviews(raw: unknown): Interview[] {
  if (!Array.isArray(raw)) return [];
  const list: Interview[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const i = entry as Record<string, unknown>;
    const at = iso(i.at);
    const round = cleanText(i.round, 80);
    if (typeof i.id !== "string" || !/^[a-f0-9-]{36}$/.test(i.id) || !at || !round) continue;
    const emailed = i.emailed && typeof i.emailed === "object" ? (i.emailed as Record<string, unknown>) : null;
    const emailedAt = iso(emailed?.at);
    const error = cleanText(emailed?.error, 300);
    list.push({
      id: i.id,
      round,
      at,
      with: cleanText(i.with, 120),
      where: cleanText(i.where, 300),
      ...(INTERVIEW_OUTCOMES.some((o) => o.value === i.outcome) ? { outcome: i.outcome as InterviewOutcome } : {}),
      ...(emailedAt ? { emailed: { at: emailedAt, ...(error ? { error } : {}) } } : {}),
    });
  }
  return list.sort((a, b) => a.at.localeCompare(b.at)).slice(0, MAX_INTERVIEWS);
}

/** Every word is somewhere in what they sent or what the team wrote about them. The CV itself isn't read. */
export function applicationMatches(application: JobApplication, search: string) {
  const all = [application.name, application.email, application.phone, application.jobTitle, application.link, application.note, ...(application.feedback ?? []).map((note) => note.text)].join("\n").toLowerCase();
  return search.toLowerCase().split(/\s+/).filter(Boolean).every((word) => all.includes(word));
}

function asFeedback(raw: unknown): FeedbackNote[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((entry) => {
      const n = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      const at = iso(n.at);
      const text = cleanText(n.text, MAX_FEEDBACK_TEXT, true);
      return typeof n.id === "string" && /^[a-f0-9-]{36}$/.test(n.id) && at && text ? [{ id: n.id, at, who: cleanText(n.who, 120), text }] : [];
    })
    .slice(-MAX_FEEDBACK_NOTES);
}

function asApplications(raw: unknown): JobApplication[] {
  if (!Array.isArray(raw)) return [];
  const list: JobApplication[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const a = entry as Record<string, unknown>;
    if (typeof a.id !== "string" || !/^[a-f0-9-]{36}$/.test(a.id) || typeof a.jobId !== "string" || !ID.test(a.jobId)) continue;
    const createdAt = iso(a.createdAt);
    if (!createdAt) continue;
    const resume = a.resume && typeof a.resume === "object" ? (a.resume as Record<string, unknown>) : null;
    const confirmation = a.confirmation && typeof a.confirmation === "object" ? (a.confirmation as Record<string, unknown>) : null;
    const confirmedAt = iso(confirmation?.at);
    const confirmError = cleanText(confirmation?.error, 300);
    const interviews = asInterviews(a.interviews);
    const feedback = asFeedback(a.feedback);
    const rejection = a.rejection && typeof a.rejection === "object" ? (a.rejection as Record<string, unknown>) : null;
    const rejectedAt = iso(rejection?.at);
    const rejectReason = cleanText(rejection?.reason, MAX_REJECTION_REASON, true);
    const rejectError = cleanText(rejection?.error, 300);
    list.push({
      id: a.id,
      jobId: a.jobId,
      jobTitle: cleanText(a.jobTitle, 100),
      name: cleanText(a.name, 80),
      email: cleanText(a.email, 200),
      phone: cleanText(a.phone, 40),
      link: safeHref(a.link) ?? "",
      note: cleanText(a.note, 3000, true),
      ...(resume && typeof resume.file === "string" && /^[a-f0-9-]{36}\.pdf$/.test(resume.file)
        ? { resume: { file: resume.file, name: cleanText(resume.name, 120) || "CV.pdf", size: Number(resume.size) || 0 } }
        : {}),
      createdAt,
      status: APPLICATION_STATUSES.some((s) => s.value === a.status) ? (a.status as ApplicationStatus) : "new",
      ...(confirmedAt ? { confirmation: { at: confirmedAt, ...(confirmError ? { error: confirmError } : {}) } } : {}),
      ...(interviews.length ? { interviews } : {}),
      ...(feedback.length ? { feedback } : {}),
      ...(rejectedAt ? { rejection: { at: rejectedAt, ...(rejectReason ? { reason: rejectReason } : {}), ...(rejectError ? { error: rejectError } : {}) } } : {}),
    });
    if (list.length >= MAX_APPLICATIONS) break;
  }
  return list;
}

function asStaff(raw: unknown): StaffMember[] {
  if (!Array.isArray(raw)) return [];
  const list: StaffMember[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const s = entry as Record<string, unknown>;
    if (typeof s.userId !== "string" || !/^[\w-]{1,64}$/.test(s.userId) || seen.has(s.userId)) continue;
    if (!SITE_ROLES.includes(s.role as SiteRole)) continue;
    seen.add(s.userId);
    list.push({ userId: s.userId, role: s.role as SiteRole, addedAt: iso(s.addedAt) ?? NOW });
  }
  return list;
}

function asLog(raw: unknown): SiteLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object")
    .map((e) => ({ at: iso(e.at) ?? NOW, who: cleanText(e.who, 120), what: cleanText(e.what, 300) }))
    .filter((e) => e.what)
    .slice(0, MAX_LOG);
}

/** The About story saved before the page was rewritten. A custom story is left as the editor wrote it. */
const OLD_ABOUT_STORY =
  "Reviewing a change is easier when you can open it. Mayfly builds each pull request into a running preview with its own link, posted on the pull request.\n\nPreviews sleep when nobody visits and wake on the next visit, so teams pay only for the hours a preview is awake. When the pull request is merged or closed, its preview is removed.";

const OLD_CAREERS_INTRO = "Help teams see their work before it ships.";

/** Saved content, checked again on the way in; anything missing or damaged falls back to the starting content. */
export function asSite(raw: unknown): SiteContent {
  const base = defaultSite();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const media = asMedia(r.media);
  const files = new Set(media.map((m) => m.file));
  const pagesRaw = r.pages && typeof r.pages === "object" ? (r.pages as Record<string, unknown>) : {};
  const pages = {} as Record<PageKey, Record<string, unknown>>;
  for (const key of PAGE_KEYS) {
    pages[key] = asFieldsRecord([...PAGE_FIELDS, ...(PAGE_EXTRA[key] ?? [])], pagesRaw[key], base.pages[key], files);
    // Older About pages were saved before the later sections existed. Fill only the missing fields.
    if (key === "about") {
      for (const [field, value] of Object.entries(base.pages.about)) {
        if (pages.about[field] === undefined) pages.about[field] = value;
      }
      if (pages.about.story === OLD_ABOUT_STORY) pages.about.story = base.pages.about.story;
    }
    // Careers was saved with a one-word heading before its redesign. Edited text is kept.
    if (key === "careers" && pages.careers.title === "Careers" && pages.careers.intro === OLD_CAREERS_INTRO) {
      pages.careers.title = base.pages.careers.title;
      pages.careers.intro = base.pages.careers.intro;
    }
  }
  const legalRaw = r.legal && typeof r.legal === "object" ? (r.legal as Record<string, unknown>) : {};
  const legal = {} as Record<LegalKey, Record<string, unknown>>;
  for (const key of LEGAL_KEYS) {
    const value = asFieldsRecord(LEGAL_FIELDS, legalRaw[key], base.legal[key], files);
    // Never shown before someone has said it was reviewed.
    if (value.reviewed !== true) value.published = false;
    const body = typeof value.body === "string" ? value.body : "";
    // The first draft was a placeholder. Use the written policy until an editor replaces that draft.
    legal[key] = !body || body.includes("This draft must be checked by a lawyer") ? { ...base.legal[key] } : value;
  }
  const site: SiteContent = { ...base, pages, legal, media, applications: asApplications(r.applications), staff: asStaff(r.staff), log: asLog(r.log) };
  for (const spec of COLLECTIONS) {
    const items = asItems(spec, r[spec.key], files);
    if (items) site[spec.key] = items;
  }
  // Content saved before the sample clients existed gets them once, if it has no clients yet.
  const samples = Array.isArray(r.samples) ? r.samples.filter((s): s is string => typeof s === "string").slice(0, 20) : [];
  if (!samples.includes("clients")) {
    if (!site.clients.length) site.clients = defaultClients();
    samples.push("clients");
  }
  // Likewise the first blog posts and the sample job openings (Madhu asked for the sample content to be shown, Dec 2026).
  if (!samples.includes("posts")) {
    if (!site.posts.length) site.posts = defaultPosts();
    samples.push("posts");
  }
  if (!samples.includes("posts-images")) {
    const have = new Set(site.posts.map((post) => post.id));
    const extra = illustratedPosts().filter((post) => !have.has(post.id));
    if (extra.length) site.posts = [...extra, ...site.posts];
    samples.push("posts-images");
  }
  site.posts = withArticles(site.posts);
  if (!samples.includes("jobs")) {
    if (!site.jobs.length) site.jobs = defaultJobs();
    samples.push("jobs");
  }
  // Questions added after the first five. Append any the saved site does not already have, once.
  if (!samples.includes("faqs-more")) {
    const have = new Set(site.faqs.map((faq) => faq.id));
    const extra = defaultFaqs().filter((faq) => !have.has(faq.id));
    if (extra.length) site.faqs = [...site.faqs, ...extra];
    samples.push("faqs-more");
  }
  // Setup help had no button at first. Give it one once, so an editor can still remove it later.
  if (!samples.includes("setup-cta")) {
    site.services = site.services.map((service) => (service.id === "svc-setup" && !service.ctaHref ? { ...service, ...SETUP_CTA } : service));
    samples.push("setup-cta");
  }
  // Nor did it say what it costs. Added once too, for the same reason.
  if (!samples.includes("setup-price")) {
    site.services = site.services.map((service) => (service.id === "svc-setup" && !service.priceNote ? { ...service, priceNote: SETUP_PRICE_NOTE } : service));
    samples.push("setup-price");
  }
  // The Careers page had no hiring steps at first. Added once, so an editor can still remove them.
  if (!samples.includes("hiring-steps")) {
    if (!site.pages.careers.hiring) site.pages.careers = { ...site.pages.careers, hiring: [...HIRING_STEPS] };
    samples.push("hiring-steps");
  }
  site.samples = samples;
  // Older saved copy still quoted Standard as the starting price. Keep a custom note if an editor changed it.
  site.services = site.services.map((service) =>
    service.priceNote === "From ₹3 an awake hour" ? { ...service, priceNote: "From ₹1.50 an awake hour" } : service,
  );
  // Older saved copy said what is free but not the price after it. An edited line is kept.
  if (Array.isArray(site.pages.home.usps)) {
    const priced = (base.pages.home.usps as string[])[0];
    site.pages.home = { ...site.pages.home, usps: (site.pages.home.usps as string[]).map((usp) => (usp === OLD_FREE_USP ? priced : usp)) };
  }
  // Older saved copy repeated the tick list in the text. Edited text is kept.
  site.services = site.services.map((service) => (service.body === OLD_PREVIEWS_BODY ? { ...service, body: PREVIEWS_BODY } : service));
  // Older saved copy didn't say what is free, and its setup button opened the contact form with no topic chosen.
  site.services = site.services.map((service) => {
    if (service.id === "svc-previews" && JSON.stringify(service.features) === JSON.stringify(OLD_PREVIEWS_FEATURES)) {
      return { ...service, features: PREVIEWS_FEATURES };
    }
    if (service.id === "svc-setup" && service.ctaLabel === SETUP_CTA.ctaLabel && service.ctaHref === "/contact") {
      return { ...service, ctaHref: SETUP_CTA.ctaHref };
    }
    return service;
  });
  site.faqs = site.faqs.map((faq) =>
    faq.id === "faq-cost" &&
    faq.answer ===
      "Only the time a preview is awake, from ₹3 an hour for a Standard preview, billed by the second. Asleep previews are free, and the Sandbox includes 30 awake hours a month (see [Pricing](/pricing))."
      ? {
          ...faq,
          answer:
            "Only the time a preview is awake, from ₹1.50 an hour (Small ₹1.50, Standard ₹3, Large ₹6), billed by the second. Asleep previews are free, and the Sandbox includes 30 awake hours a month (see [Pricing](/pricing)).",
        }
      : faq,
  );
  // Older saved posts still named a half-hour sleep. Keep a custom sentence if an editor changed it.
  site.posts = site.posts.map((post) => {
    const summary = typeof post.summary === "string" ? post.summary : "";
    const body = typeof post.body === "string" ? post.body : "";
    const nextSummary = summary
      .replaceAll("After a quiet half hour Mayfly stops the preview.", "When nobody has visited for a while, Mayfly stops the preview.")
      .replaceAll("Mayfly stops it after a quiet half hour, and the clock stops with it.", "Mayfly stops it when nobody has visited for a while, and the clock stops with it.");
    const nextBody = body
      .replaceAll("Mayfly stops it after a quiet half hour, and the clock stops with it.", "Mayfly stops it when nobody has visited for a while, and the clock stops with it.")
      .replaceAll("If nobody visits for half an hour, Mayfly stops the preview.", "When nobody has visited for a while, Mayfly stops the preview.");
    return nextSummary === summary && nextBody === body ? post : { ...post, summary: nextSummary, body: nextBody };
  });
  return site;
}

// ---------- What the public sees ----------

export type PublicSite = Omit<SiteContent, "applications" | "staff" | "log" | "media" | "samples">;

const isShown = (item: Item) => item.published === true;

/** Only what is switched on for the website: no drafts, applications, staff, change log or upload details. */
export function publicSite(site: SiteContent, now = Date.now()): PublicSite {
  const shown = (items: Item[]) => items.filter(isShown);
  const real = (item: Item) => item.sample !== true;
  const jobs = shown(site.jobs)
    .filter(real)
    .map((job) => {
      const closes = typeof job.closes === "string" ? Date.parse(`${job.closes}T23:59:59+05:30`) : NaN;
      return { ...job, open: job.open === true && !(Number.isFinite(closes) && closes < now) };
    });
  const legal = {} as Record<LegalKey, Record<string, unknown>>;
  for (const key of LEGAL_KEYS) {
    const page = site.legal[key];
    legal[key] = page.published === true && page.reviewed === true ? page : { title: page.title, published: false };
  }
  return {
    pages: site.pages,
    legal,
    services: shown(site.services),
    posts: shown(site.posts).filter(real).sort((a, b) => postDate(b).localeCompare(postDate(a))),
    jobs,
    clients: shown(site.clients).filter(real),
    testimonials: shown(site.testimonials).filter(real),
    faqs: shown(site.faqs),
    team: shown(site.team),
    milestones: shown(site.milestones),
  };
}

/**
 * Website sections left out of the menus while they have nothing to show: only the blog. Careers, Clients and
 * Testimonials always show, because their pages invite people to get in touch when there are no entries yet.
 */
export function emptySiteSections(site: PublicSite): "blog"[] {
  return site.posts.length ? [] : ["blog"];
}

/** The date a post shows: the one an editor picked, else the day it was first shown. */
export function postDate(post: Item) {
  if (typeof post.date === "string") return post.date;
  return (post.publishedAt ?? post.createdAt).slice(0, 10);
}

export function formatDay(day: string) {
  const at = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// ---------- Who may change what ----------

export type Editor = { admin: true; role?: undefined; label: string } | { admin: false; role: SiteRole; label: string; userId: string };

export function canEditCollection(editor: Editor, key: CollectionKey) {
  return editor.admin || Boolean(collectionSpec(key)?.roles.includes(editor.role));
}
export function canEditPage(editor: Editor, key: PageKey) {
  return editor.admin || PAGE_ROLES[key].includes(editor.role);
}
export function canEditLegal(editor: Editor) {
  return editor.admin || editor.role === "editor";
}
export function canSeeApplications(editor: Editor) {
  return editor.admin || editor.role === "editor" || editor.role === "hiring";
}
export function canUseMedia(editor: Editor) {
  return editor.admin || editor.role === "editor" || editor.role === "writer";
}

/**
 * Mayfly's public profiles. Each can be changed with a NEXT_PUBLIC_SOCIAL_* setting at build time. LinkedIn has a
 * default. GitHub has none: its footer icon stays as a placeholder without a link until NEXT_PUBLIC_SOCIAL_GITHUB is
 * set. X shows only when set.
 */
export const GITHUB_URL = process.env.NEXT_PUBLIC_SOCIAL_GITHUB?.trim() || "";
export const LINKEDIN_URL = process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN?.trim() || "https://www.linkedin.com/company/mayflyy/posts/";
export const X_URL = process.env.NEXT_PUBLIC_SOCIAL_X?.trim() || "";

/**
 * Email and WhatsApp for the Contact us page. Until they are set (NEXT_PUBLIC_CONTACT_EMAIL, and
 * NEXT_PUBLIC_CONTACT_WHATSAPP as the full number with country code, e.g. +91 98765 43210) the page shows them as
 * "Coming soon" placeholders without a link. Values that don't look right are ignored rather than linked.
 */
const rawEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() ?? "";
export const CONTACT_EMAIL = /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(rawEmail) ? rawEmail : "";
const rawWhatsapp = (process.env.NEXT_PUBLIC_CONTACT_WHATSAPP ?? "").replace(/[\s()+-]/g, "");
/** Digits only, with the country code (what wa.me links need). */
export const CONTACT_WHATSAPP = /^\d{8,15}$/.test(rawWhatsapp) ? rawWhatsapp : "";

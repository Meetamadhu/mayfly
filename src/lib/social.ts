/**
 * Mayfly's public profiles. Each can be changed with a NEXT_PUBLIC_SOCIAL_* setting at build time.
 */
export const GITHUB_URL = process.env.NEXT_PUBLIC_SOCIAL_GITHUB?.trim() || "https://github.com/Meetamadhu/mayfly";
export const LINKEDIN_URL = process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN?.trim() || "https://www.linkedin.com/company/mayflyy/posts/";
export const INSTAGRAM_URL = process.env.NEXT_PUBLIC_SOCIAL_INSTAGRAM?.trim() || "https://www.instagram.com/mayflyinfo/";
/** "@mayflyinfo", read from the address so the two always match. */
export const INSTAGRAM_HANDLE = /instagram\.com\/([\w.]+)/i.exec(INSTAGRAM_URL)?.[1] ?? "";
export const X_URL = process.env.NEXT_PUBLIC_SOCIAL_X?.trim() || "https://x.com/mayflydevops";
export const PINTEREST_URL = process.env.NEXT_PUBLIC_SOCIAL_PINTEREST?.trim() || "https://in.pinterest.com/mayfly565/mayfly/";
export const SNAPCHAT_URL = process.env.NEXT_PUBLIC_SOCIAL_SNAPCHAT?.trim() || "https://www.snapchat.com/@mayflydevops";
export const MASTODON_URL = process.env.NEXT_PUBLIC_SOCIAL_MASTODON?.trim() || "https://mastodon.social/@mayflydevops";

/**
 * Email and WhatsApp for the Contact us page. Until they are set (NEXT_PUBLIC_CONTACT_EMAIL, and
 * NEXT_PUBLIC_CONTACT_WHATSAPP as the full number with country code, e.g. +91 98765 43210) the page shows them as
 * "Coming soon" placeholders without a link. Values that don't look right are ignored rather than linked.
 */
const rawEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() ?? "";
export const CONTACT_EMAIL = /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(rawEmail) ? rawEmail : "";
/** Mayfly's phone number (India), used for both calls and WhatsApp unless a NEXT_PUBLIC_CONTACT_* setting replaces it. */
const DEFAULT_PHONE = "917070496387";
function digits(value: string | undefined) {
  const raw = (value ?? "").replace(/[\s()+-]/g, "");
  return /^\d{8,15}$/.test(raw) ? raw : "";
}
/** Digits only, with the country code (what wa.me links need). */
export const CONTACT_WHATSAPP = digits(process.env.NEXT_PUBLIC_CONTACT_WHATSAPP) || DEFAULT_PHONE;
/** Digits only, with the country code (for tel: links). */
export const CONTACT_PHONE = digits(process.env.NEXT_PUBLIC_CONTACT_PHONE) || DEFAULT_PHONE;

/** "+91 70704 96387" for an Indian number, otherwise "+" and the digits. */
export function formatPhone(number: string) {
  const india = /^91(\d{5})(\d{5})$/.exec(number);
  return india ? `+91 ${india[1]} ${india[2]}` : `+${number}`;
}

/** The picture shown when a page of the site is shared in a chat or on social media. */
export const SHARE_IMAGE = {
  url: "/media/mayfly-intro-poster.jpg",
  width: 848,
  height: 480,
  alt: "Mayfly: every pull request deserves its own environment.",
};

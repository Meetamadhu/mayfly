/**
 * Mayfly's public profiles. Each can be changed with a NEXT_PUBLIC_SOCIAL_* setting at build time. LinkedIn has a
 * default. GitHub has none: its footer icon stays as a placeholder without a link until NEXT_PUBLIC_SOCIAL_GITHUB is
 * set. X shows only when set.
 */
export const GITHUB_URL = process.env.NEXT_PUBLIC_SOCIAL_GITHUB?.trim() || "";
export const LINKEDIN_URL = process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN?.trim() || "https://www.linkedin.com/company/mayflyy/posts/";
export const X_URL = process.env.NEXT_PUBLIC_SOCIAL_X?.trim() || "";

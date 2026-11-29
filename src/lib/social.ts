/**
 * Mayfly's public profiles. Each can be changed with a NEXT_PUBLIC_SOCIAL_* setting at build time; LinkedIn and
 * GitHub have defaults, X shows only when set.
 */
export const GITHUB_URL = process.env.NEXT_PUBLIC_SOCIAL_GITHUB?.trim() || "https://github.com/Meetamadhu/mayfly";
export const LINKEDIN_URL = process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN?.trim() || "https://www.linkedin.com/company/mayflyy/posts/";
export const X_URL = process.env.NEXT_PUBLIC_SOCIAL_X?.trim() || "";

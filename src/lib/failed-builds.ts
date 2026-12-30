import type { Environment } from "./types";

/**
 * Failed builds the admin still has to look at. Mayfly removes a failed preview by itself after a few minutes
 * (PREVIEW_STUCK_MINUTES), so counting only previews with the status "failed" would drop back to 0 before anyone saw it.
 */

/** How long a failed build keeps counting after Mayfly removed its preview. */
export const KEEP_FAILED_DAYS = 7;

/** The build failed or got stuck, and Mayfly removed the preview itself. */
export function removedAfterFailure(env: Environment) {
  return env.status === "destroyed" && (env.destroyReason === "failed" || env.destroyReason === "stuck");
}

/**
 * Failed previews, plus those removed after failing in the last seven days, newest first. A removed one stops counting
 * once its pull request has a newer preview.
 */
export function failedBuilds(environments: Environment[], nowMs: number): Environment[] {
  const newest = new Map<string, Environment>();
  const keyOf = (env: Environment) => `${env.repository.toLowerCase()}#${env.prNumber}`;
  for (const env of environments) {
    const other = newest.get(keyOf(env));
    if (!other || env.createdAt > other.createdAt) newest.set(keyOf(env), env);
  }
  const cutoff = nowMs - KEEP_FAILED_DAYS * 86_400_000;
  return environments
    .filter((env) => {
      if (env.status === "failed") return true;
      return removedAfterFailure(env) && newest.get(keyOf(env)) === env && Date.parse(env.destroyedAt ?? env.updatedAt) >= cutoff;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

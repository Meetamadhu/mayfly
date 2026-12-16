/**
 * Slows down guessing promo codes: each client account gets MAX_MISSES wrong codes per WINDOW_MS, then waits.
 * Kept in memory (a restart forgets it), like the sign-in limits.
 */
const MAX_MISSES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const misses = new Map<string, { count: number; since: number }>();

export function promoAttemptsLeft(accountId: string, now = Date.now()): boolean {
  const entry = misses.get(accountId);
  if (!entry || now - entry.since >= WINDOW_MS) return true;
  return entry.count < MAX_MISSES;
}

export function notePromoMiss(accountId: string, now = Date.now()) {
  const entry = misses.get(accountId);
  if (!entry || now - entry.since >= WINDOW_MS) misses.set(accountId, { count: 1, since: now });
  else entry.count += 1;
  if (misses.size > 10000) misses.clear();
}

/** Who has a page open right now, as far as live chat needs to know. In memory: after a restart everyone is simply away. */
const TEAM = "";
const seen = new Map<string, number>();
/** The admin's pages ask for their menu's numbers every 30 seconds, and an open chat asks every few. */
const AWAY_AFTER = { team: 75_000, client: 30_000 };

export function seenNow(userId?: string) {
  seen.set(userId ?? TEAM, Date.now());
  if (seen.size > 5000) for (const [id, at] of seen) if (Date.now() - at > AWAY_AFTER.team) seen.delete(id);
}

export const isHere = (userId?: string) => Date.now() - (seen.get(userId ?? TEAM) ?? 0) < (userId === undefined ? AWAY_AFTER.team : AWAY_AFTER.client);

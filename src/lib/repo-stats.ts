import { repoKey } from "./ownership";
import { STANDARD_RATE } from "./plans";
import type { State } from "./store";
import { isLiveStatus } from "./types";

/** One repository's previews and this month's cost, for Admin → Accounts. */
export type RepoStat = { previews: number; awakeHours: number; monthCost: number };

/**
 * Per repository: live previews (running or asleep) and this calendar month's (UTC) awake time and what it cost at
 * the Standard rate, the same way credit is charged (awake time weighted by size).
 */
export function repoStats(state: State, now = Date.now()): Record<string, RepoStat> {
  const month = new Date(now).toISOString().slice(0, 7);
  const stats: Record<string, RepoStat> = {};
  const stat = (repository: string) => (stats[repoKey(repository)] ??= { previews: 0, awakeHours: 0, monthCost: 0 });
  for (const env of state.environments) if (isLiveStatus(env.status)) stat(env.repository).previews += 1;
  const weighted: Record<string, { seconds: number; weighted: number }> = {};
  for (const [day, usage] of Object.entries(state.usage?.days ?? {})) {
    if (!day.startsWith(month)) continue;
    for (const [repository, repo] of Object.entries(usage.repos ?? {})) {
      const key = repoKey(repository);
      const sum = (weighted[key] ??= { seconds: 0, weighted: 0 });
      sum.seconds += repo.awakeSeconds;
      sum.weighted += repo.awakeWeighted ?? repo.awakeSeconds;
    }
  }
  for (const [repository, sum] of Object.entries(weighted)) {
    const entry = stat(repository);
    entry.awakeHours = Math.round((sum.seconds / 3600) * 10) / 10;
    entry.monthCost = Math.round((sum.weighted / 3600) * STANDARD_RATE * 100) / 100;
  }
  return stats;
}

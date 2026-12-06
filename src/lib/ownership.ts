import type { User } from "./accounts";
import { moneySeconds } from "./sizes";
import { isLiveStatus, type Overview, type UsageDay, type UsageMonth } from "./types";

/**
 * Which account owns which repository (user accounts, step 2).
 *
 * `repoOwners` maps a lower-case "owner/name" to a user id. When the GitHub App is installed by someone who has no
 * Mayfly account yet, the repository is kept for them as `gh:<GitHub user id>` and becomes theirs the first time
 * they sign in with GitHub.
 */
export type RepoOwners = Record<string, string>;

const REPO = /^[\w.-]+\/[\w.-]+$/;
const OWNER = /^(gh:[1-9]\d{0,15}|[\w-]{1,64})$/;
const MAX_REPOS = 20000;

export function repoKey(repository: string) {
  return repository.trim().toLowerCase();
}

export function asRepoOwners(value: unknown): RepoOwners | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: RepoOwners = {};
  let count = 0;
  for (const [repository, owner] of Object.entries(value as Record<string, unknown>)) {
    if (!REPO.test(repository) || typeof owner !== "string" || !OWNER.test(owner)) continue;
    out[repoKey(repository)] = owner;
    if (++count >= MAX_REPOS) break;
  }
  return out;
}

/** The repositories that belong to a user. */
export function reposOf(owners: RepoOwners | undefined, userId: string): Set<string> {
  const repos = new Set<string>();
  for (const [repository, owner] of Object.entries(owners ?? {})) if (owner === userId) repos.add(repository);
  return repos;
}

/** Repositories kept for a GitHub account become this user's when they sign in with GitHub. */
export function claimPending(owners: RepoOwners | undefined, user: User): { owners: RepoOwners; claimed: number } {
  const out: RepoOwners = { ...(owners ?? {}) };
  if (!user.githubId) return { owners: out, claimed: 0 };
  const pending = `gh:${user.githubId}`;
  let claimed = 0;
  for (const [repository, owner] of Object.entries(out)) {
    if (owner === pending) {
      out[repository] = user.id;
      claimed += 1;
    }
  }
  return { owners: out, claimed };
}

type Repo = { full_name?: unknown };
type InstallPayload = {
  action?: unknown;
  sender?: { id?: unknown };
  repositories?: Repo[];
  repositories_added?: Repo[];
  repositories_removed?: Repo[];
};

function names(list: Repo[] | undefined) {
  return (Array.isArray(list) ? list : [])
    .map((repo) => (typeof repo?.full_name === "string" ? repoKey(repo.full_name) : ""))
    .filter((name) => REPO.test(name));
}

/**
 * The GitHub App was installed, removed, or given other repositories. Repositories added go to the account of the
 * person who did it (or are kept for their GitHub account), unless another account already has them. Removed
 * repositories, and all of an uninstalled app's repositories, stop belonging to anyone.
 */
export function applyInstallation(
  owners: RepoOwners | undefined,
  users: User[] | undefined,
  eventName: string | null,
  payload: unknown,
): RepoOwners {
  const out: RepoOwners = { ...(owners ?? {}) };
  if (!payload || typeof payload !== "object") return out;
  const body = payload as InstallPayload;
  const senderId = typeof body.sender?.id === "number" && Number.isInteger(body.sender.id) && body.sender.id > 0 ? body.sender.id : null;
  const owner = senderId ? (users ?? []).find((user) => user.githubId === senderId)?.id ?? `gh:${senderId}` : null;
  let added: string[] = [];
  let removed: string[] = [];
  if (eventName === "installation") {
    if (body.action === "created" || body.action === "new_permissions_accepted") added = names(body.repositories);
    if (body.action === "deleted") removed = names(body.repositories);
  } else if (eventName === "installation_repositories") {
    added = names(body.repositories_added);
    removed = names(body.repositories_removed);
  }
  for (const repository of removed) delete out[repository];
  if (owner) for (const repository of added) if (!out[repository]) out[repository] = owner;
  return out;
}

function sumRepos(day: UsageDay, keep: (repository: string) => boolean): UsageDay {
  const total: UsageDay = { awakeSeconds: 0, asleepSeconds: 0, awakeWeighted: 0, asleepWeighted: 0, repos: {} };
  for (const [repository, usage] of Object.entries(day.repos ?? {})) {
    if (!keep(repoKey(repository))) continue;
    total.awakeSeconds += usage.awakeSeconds;
    total.asleepSeconds += usage.asleepSeconds;
    total.awakeWeighted! += usage.awakeWeighted ?? usage.awakeSeconds;
    total.asleepWeighted! += usage.asleepWeighted ?? usage.asleepSeconds;
    total.repos![repository] = usage;
  }
  return total;
}

/** The month's usage counting only these repositories (from the per-repository daily split). */
export function usageFor(usage: UsageMonth, repos: Set<string>): UsageMonth {
  return usageWhere(usage, (repository) => repos.has(repository));
}

/** The month's usage counting only the repositories `keep` accepts (lower-case owner/name). */
export function usageWhere(usage: UsageMonth, keep: (repository: string) => boolean): UsageMonth {
  const days: Record<string, UsageDay> = {};
  const month: UsageMonth = { month: usage.month, awakeSeconds: 0, asleepSeconds: 0, awakeWeighted: 0, asleepWeighted: 0, lastSampleAt: usage.lastSampleAt, days };
  for (const [key, day] of Object.entries(usage.days ?? {})) {
    const mine = sumRepos(day, keep);
    days[key] = mine;
    if (key.startsWith(usage.month)) {
      month.awakeSeconds += mine.awakeSeconds;
      month.asleepSeconds += mine.asleepSeconds;
      month.awakeWeighted! += mine.awakeWeighted ?? 0;
      month.asleepWeighted! += mine.asleepWeighted ?? 0;
    }
  }
  return month;
}

/** The overview a signed-in user sees: only their repositories' previews, totals and usage. */
export function overviewFor(overview: Overview, repos: Set<string>): Overview {
  const environments = overview.environments.filter((env) => repos.has(repoKey(env.repository)));
  const deployments = overview.deployments.filter((record) => repos.has(repoKey(record.repository)));
  const usage = usageFor(overview.usage, repos);
  return {
    ...overview,
    environments,
    deployments,
    summary: {
      live: environments.filter((env) => isLiveStatus(env.status)).length,
      destroyed: environments.filter((env) => env.status === "destroyed").length,
      failed: environments.filter((env) => env.status === "failed").length,
      awake: environments.filter((env) => isLiveStatus(env.status) && env.sleep === "awake").length,
      waking: environments.filter((env) => isLiveStatus(env.status) && env.sleep === "waking").length,
      asleep: environments.filter((env) => isLiveStatus(env.status) && env.sleep === "asleep").length,
    },
    usage,
    savedEstimate: (moneySeconds(usage).asleep / 3600) * overview.costPerHour,
  };
}

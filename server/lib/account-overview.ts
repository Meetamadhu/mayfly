import type { User } from "@/lib/accounts";
import { accountLogFor } from "@/lib/account-log";
import { creditLeft, razorpaySettings } from "@/lib/billing";
import { creditAlert } from "@/lib/credit-alert";
import { environmentsOf, ledgerOf, usageOf } from "@/lib/ledger";
import { repoKey, reposOf } from "@/lib/ownership";
import { countedPreviews, currentPlan, STANDARD_RATE } from "@/lib/plans";
import type { State } from "@/lib/store";
import { accountIdOf, teamMembers, teamRoleOf } from "@/lib/teams";
import type { Environment } from "@/lib/types";

/**
 * What the account overview pages show: a customer's own (/account) and one client's for the admin
 * (/admin/accounts/:id). Every field is picked by name, so password hashes, two-step secrets and email-change
 * tokens never leave the server.
 */

const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

/** The ways this person can sign in. */
function signInMethods(user: User) {
  return [
    ...(user.passwordHash ? ["Password"] : []),
    ...(user.githubId || user.githubLogin ? ["GitHub"] : []),
    ...(user.googleId ? ["Google"] : []),
  ];
}

/** One person's account details. */
export function personDetails(state: State, user: User) {
  const accountId = accountIdOf(state.users, user.id);
  const owner = state.users?.find((item) => item.id === accountId);
  return {
    id: user.id,
    name: user.name,
    email: user.email ?? null,
    githubLogin: user.githubLogin ?? null,
    createdAt: user.createdAt,
    lastSignInAt: user.lastSignInAt ?? null,
    signIn: signInMethods(user),
    twoStep: Boolean(user.twoStep),
    role: teamRoleOf(state.users, user.id),
    owner: accountId !== user.id && owner ? { id: owner.id, name: owner.name } : null,
    teamSize: teamMembers(state.users, accountId).length,
  };
}

/** This month's (UTC) use of each repository billed to the account, counted the way credit is charged. */
export function repoUsage(state: State, accountId: string, isDemo: (env: Environment) => boolean, now = Date.now()) {
  const month = new Date(now).toISOString().slice(0, 7);
  const billed = currentPlan(ledgerOf(state, accountId).plan).billed;
  const rows = new Map([...reposOf(state.repoOwners, accountId)].sort().map((repository) => [repository, { previews: 0, seconds: 0 }]));
  for (const env of countedPreviews(environmentsOf(state, accountId), isDemo)) {
    const row = rows.get(repoKey(env.repository));
    if (row) row.previews += 1;
  }
  for (const [day, totals] of Object.entries(usageOf(state, accountId)?.days ?? {})) {
    if (!day.startsWith(month)) continue;
    for (const [repository, item] of Object.entries(totals.repos ?? {})) {
      const row = rows.get(repoKey(repository));
      if (row) row.seconds += item.awakeWeighted ?? item.awakeSeconds;
    }
  }
  return [...rows].map(([repository, row]) => ({
    repository,
    previews: row.previews,
    awakeHours: round(row.seconds / 3600, 1),
    cost: billed ? round((row.seconds / 3600) * STANDARD_RATE) : 0,
  }));
}

/** The parts of an account's billing both pages add to the Billing page's own figures. */
export function billingExtras(state: State, accountId: string, isDemo: (env: Environment) => boolean) {
  const ledger = ledgerOf(state, accountId);
  const paid = (ledger.billing?.orders ?? []).filter((order) => order.status === "paid");
  const total = paid.reduce((sum, order) => sum + order.amount, 0);
  const refunded = paid.reduce((sum, order) => sum + (order.refunds ?? []).reduce((part, refund) => part + refund.amount, 0), 0);
  return {
    creditAlert: creditAlert(ledger, razorpaySettings().enabled)?.level ?? null,
    repositories: repoUsage(state, accountId, isDemo),
    pendingRepositories: (state.repoRequests ?? []).filter((item) => item.accountId === accountId).map((item) => item.repository),
    paid: { count: paid.length, total: round(total), refunded: round(refunded) },
  };
}

/** What only the admin sees about a client. */
export function adminExtras(state: State, user: User) {
  const accountId = accountIdOf(state.users, user.id);
  const owner = state.users?.find((item) => item.id === accountId);
  // A team member may still hold credit, payments or repositories from before they joined.
  const own = accountId !== user.id ? state.accounts?.[user.id]?.billing : undefined;
  const ownPaid = (own?.orders ?? []).filter((order) => order.status === "paid").length;
  const ownRepos = accountId !== user.id ? [...reposOf(state.repoOwners, user.id)].sort() : [];
  return {
    suspendedAt: user.suspendedAt ?? owner?.suspendedAt ?? null,
    emailUnverified: Boolean(user.emailUnverified),
    members: teamMembers(state.users, accountId).map((member) => ({
      id: member.id,
      name: member.name,
      email: member.email ?? null,
      role: teamRoleOf(state.users, member.id),
      lastSignInAt: member.lastSignInAt ?? null,
    })),
    activity: accountLogFor(state, accountId, 20).map((entry) => ({
      at: entry.at,
      detail: entry.detail,
      by: entry.actorId ? (entry.actorName ?? "Someone") : "Mayfly",
    })),
    separate:
      ownPaid > 0 || ownRepos.length > 0 || (own?.credited ?? 0) > 0
        ? { credit: creditLeft(own), payments: ownPaid, repositories: ownRepos }
        : null,
  };
}

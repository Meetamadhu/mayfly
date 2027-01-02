import { logAccount } from "@/lib/account-log";
import { hiddenEmail } from "@/lib/deleted-accounts";
import { ledgerFor, ledgerOf } from "@/lib/ledger";
import { DEFAULT_PLAN, PLANS } from "@/lib/plans";
import type { User } from "@/lib/accounts";
import type { State } from "@/lib/store";

export type Removed = { user: User; freed: string[]; running: string[] };

/**
 * Deletes an account from the state (the caller saves it and puts `running` previews to sleep). Its repositories go
 * back to the server's own plan. Paid orders stay, with the person's name, so revenue, receipts and GST invoices still
 * add up. A team owner with members can't be deleted until they are removed. Used by the admin and by people deleting
 * their own account.
 */
export function removeAccount(
  state: State,
  userId: string,
  by: { actorId: string | null; detail: (user: User) => string; reason?: string },
): Removed | { members: number } | null {
  const user = state.users?.find((item) => item.id === userId);
  if (!user) return null;
  const members = (state.users ?? []).filter((item) => item.teamOwnerId === userId).length;
  if (members > 0) return { members };
  const running = state.environments
    .filter((env) => (env.status === "ready" || env.status === "updating") && ledgerFor(state, env.repository) === userId)
    .map((env) => env.id);
  // Logged first, while the person is still on the list, so the entry carries their name.
  logAccount(state, { accountId: user.teamOwnerId ?? userId, actorId: by.actorId, kind: "account_deleted", detail: by.detail(user) });
  const ledgerBefore = ledgerOf(state, userId);
  const planId = ledgerBefore.plan?.id ?? DEFAULT_PLAN;
  const email = user.email ? hiddenEmail(user.email) : undefined;
  state.deletedAccounts = [
    {
      id: user.id,
      name: user.name,
      ...(email ? { email } : {}),
      kind: user.teamOwnerId ? "member" : "client",
      plan: user.teamOwnerId ? "" : (PLANS[planId]?.name ?? planId),
      paid: Boolean(ledgerBefore.billing?.orders.some((order) => order.status === "paid" && order.mode === "live")),
      createdAt: user.createdAt,
      deletedAt: new Date().toISOString(),
      by: by.actorId === null ? "admin" : "self",
      ...(by.reason ? { reason: by.reason } : {}),
    },
    ...(state.deletedAccounts ?? []),
  ];
  const freed: string[] = [];
  if (state.repoOwners) {
    for (const [repo, owner] of Object.entries(state.repoOwners)) {
      if (owner === userId) {
        delete state.repoOwners[repo];
        freed.push(repo);
      }
    }
  }
  state.users = (state.users ?? []).filter((item) => item.id !== userId);
  state.teamInvites = state.teamInvites?.filter((invite) => invite.ownerId !== userId);
  state.resetLinks = state.resetLinks?.filter((link) => link.userId !== userId);
  if (user.email) state.loginLinks = state.loginLinks?.filter((link) => link.email !== user.email);
  state.repoRequests = state.repoRequests?.filter((request) => request.accountId !== userId);
  const ledger = state.accounts?.[userId];
  if (ledger && state.accounts) {
    if (ledger.billing?.orders?.length) {
      // A deleted client's chat links go with them; only payment records stay.
      const { chat: _chat, ...kept } = ledger;
      void _chat;
      state.accounts[userId] = {
        ...kept,
        removed: { name: user.name, ...(user.email ? { email: user.email } : {}), at: new Date().toISOString() },
      };
    } else {
      delete state.accounts[userId];
    }
  }
  return { user, freed, running };
}

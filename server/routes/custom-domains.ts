import express, { Router, type Request, type Response } from "express";
import { cookieFrom, USER_COOKIE, userIdFromSession, type User } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { logAccount } from "@/lib/account-log";
import { createLimiter } from "@/lib/contact";
import {
  cleanDomain,
  customDomainsOn,
  domainView,
  liveDomain,
  MAX_DOMAINS_PER_ACCOUNT,
  newDomainToken,
  parsePreviewHost,
  pointsHere,
  stillVerified,
  txtHasToken,
  wwwPointsHere,
  type CustomDomain,
} from "@/lib/custom-domains";
import { repoKey } from "@/lib/ownership";
import { fromThisMachine, mayflyHome } from "@/lib/preview-ports";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { accountIdOf, canManageTeam } from "@/lib/teams";
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * Custom domains for a client's previews (owner and team admins of the account that owns the repository):
 *   GET    /api/repos/:owner/:name/domain          the repository's domain, the DNS records to add, and its status
 *   PUT    /api/repos/:owner/:name/domain          { domain } sets it (replaces any earlier one), unverified
 *   POST   /api/repos/:owner/:name/domain/verify   looks for the TXT record now; verified once it's found
 *   DELETE /api/repos/:owner/:name/domain          removes it; previews go back to Mayfly's own address
 * Admin:
 *   GET    /api/admin/domains                      every domain, verified or not
 *   DELETE /api/admin/domains/:domain              removes one
 * Web server in front of Mayfly (this machine only):
 *   GET    /api/domains/tls-check?domain=<host>    200 when a certificate may be requested for that name
 *
 * A repository that isn't the account's answers 404 either way, so nobody learns whether another client has it.
 */
export const customDomainsRouter = Router();

const json = express.json({ limit: "4kb" });
const changesPerAccount = createLimiter(30, 60 * 60 * 1000);
const checksPerAccount = createLimiter(60, 60 * 60 * 1000);

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

function repositoryFrom(req: Request) {
  const value = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw) ?? "";
  const repository = repoKey(`${value(req.params.owner)}/${value(req.params.name)}`);
  return /^[\w.-]+\/[\w.-]+$/.test(repository) && repository.length <= 200 ? repository : null;
}

function mayflyHostName() {
  try {
    return new URL(mayflyHome()).hostname;
  } catch {
    return "";
  }
}

async function allowed(req: Request, res: Response): Promise<{ user: User; state: State; accountId: string; repository: string } | null> {
  const id = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  const state = await loadState();
  const user = id ? state.users?.find((item) => item.id === id) : undefined;
  if (!user) {
    sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to manage your repositories." }, 401);
    return null;
  }
  if (req.method !== "GET" && !originMatchesHost(header(req))) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return null;
  }
  if (!canManageTeam(state.users, user.id)) {
    sendJson(res, { ok: false, code: "team_member", error: "Only your team owner and team admins can set a domain." }, 403);
    return null;
  }
  const accountId = accountIdOf(state.users, user.id);
  const repository = repositoryFrom(req);
  if (!repository || state.repoOwners?.[repository] !== accountId) {
    sendJson(res, { ok: false, code: "not_found", error: "That repository isn't connected to your account." }, 404);
    return null;
  }
  return { user, state, accountId, repository };
}

function entryFor(state: State, accountId: string, repository: string) {
  return (state.customDomains ?? []).find((item) => item.accountId === accountId && item.repository === repository) ?? null;
}

async function view(state: State, accountId: string, repository: string, withDns = false) {
  const entry = entryFor(state, accountId, repository);
  const host = mayflyHostName();
  return {
    ok: true,
    repository,
    enabled: customDomainsOn(),
    mayflyHost: host,
    domain: entry ? domainView(entry) : null,
    // Only worked out when asked (Check now), since it looks up DNS.
    pointsHere: entry && withDns ? await pointsHere(entry.domain, host) : null,
  };
}

const notYours = { ok: false as const, status: 404, error: "That repository isn't connected to your account." };

customDomainsRouter.get(
  "/api/repos/:owner/:name/domain",
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    sendJson(res, await view(who.state, who.accountId, who.repository));
  }),
);

customDomainsRouter.put(
  "/api/repos/:owner/:name/domain",
  (req, res, next) =>
    json(req, res, (err?: unknown) => {
      if (err) {
        sendJson(res, { ok: false, code: "invalid", error: "Send the domain as JSON." }, 400);
        return;
      }
      next();
    }),
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    if (!changesPerAccount(who.accountId)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many changes just now. Try again later." }, 429);
      return;
    }
    const cleaned = cleanDomain((req.body as { domain?: unknown } | undefined)?.domain, mayflyHostName());
    if (!cleaned.ok) {
      sendJson(res, { ok: false, code: "invalid", error: cleaned.error }, 400);
      return;
    }
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.repoOwners?.[who.repository] !== who.accountId) return notYours;
      const list = state.customDomains ?? [];
      const current = entryFor(state, who.accountId, who.repository);
      if (current?.domain === cleaned.domain) return { ok: true as const, state };
      // A domain another account verified is theirs. Pending claims don't block: only DNS decides.
      if (list.some((item) => item.domain === cleaned.domain && item.verifiedAt && item.accountId !== who.accountId)) {
        return { ok: false as const, status: 409, error: "That domain is already in use on Mayfly." };
      }
      if (list.some((item) => item.domain === cleaned.domain && item.accountId === who.accountId)) {
        return { ok: false as const, status: 409, error: "Your account already uses that domain for another repository." };
      }
      const others = list.filter((item) => !(item.accountId === who.accountId && item.repository === who.repository));
      if (others.filter((item) => item.accountId === who.accountId).length >= MAX_DOMAINS_PER_ACCOUNT) {
        return { ok: false as const, status: 400, error: `An account can have up to ${MAX_DOMAINS_PER_ACCOUNT} domains.` };
      }
      const entry: CustomDomain = {
        domain: cleaned.domain,
        repository: who.repository,
        accountId: who.accountId,
        token: newDomainToken(),
        createdAt: new Date().toISOString(),
        createdBy: who.user.id,
      };
      state.customDomains = [...others, entry];
      const detail = current ? `${who.repository}: ${cleaned.domain} (was ${current.domain})` : `${who.repository}: ${cleaned.domain}`;
      logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "domain_added", detail });
      await saveState(state);
      console.log(`[domains] account ${who.accountId} set ${cleaned.domain} for ${who.repository}`);
      return { ok: true as const, state };
    });
    if (!result.ok) {
      sendJson(res, { ok: false, code: result.status === 404 ? "not_found" : result.status === 409 ? "taken" : "invalid", error: result.error }, result.status);
      return;
    }
    sendJson(res, await view(result.state, who.accountId, who.repository));
  }),
);

customDomainsRouter.post(
  "/api/repos/:owner/:name/domain/verify",
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    if (!checksPerAccount(who.accountId)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many checks just now. Try again in a few minutes." }, 429);
      return;
    }
    const entry = entryFor(who.state, who.accountId, who.repository);
    if (!entry) {
      sendJson(res, { ok: false, code: "not_found", error: "Add a domain first." }, 404);
      return;
    }
    // DNS is looked up outside the lock; the result is saved only if nothing changed meanwhile.
    const found = await txtHasToken(entry.domain, entry.token);
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.repoOwners?.[who.repository] !== who.accountId) return notYours;
      const list = state.customDomains ?? [];
      const index = list.findIndex((item) => item.accountId === who.accountId && item.repository === who.repository && item.token === entry.token);
      if (index === -1) return { ok: true as const, state };
      const now = new Date().toISOString();
      let next: CustomDomain = { ...list[index], checkedAt: now };
      if (found.ok) {
        const taken = list.some((item) => item.domain === entry.domain && item.verifiedAt && item.accountId !== who.accountId);
        if (taken) {
          next = { ...next, lastProblem: "That domain is already in use on Mayfly." };
        } else {
          const firstTime = !next.verifiedAt;
          next = { ...next, verifiedAt: next.verifiedAt ?? now };
          delete next.lastProblem;
          if (firstTime) {
            logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "domain_verified", detail: `${who.repository}: ${entry.domain}` });
            console.log(`[domains] ${entry.domain} verified for ${who.repository}`);
          }
        }
      } else if (!next.verifiedAt) {
        next = { ...next, lastProblem: found.problem ?? "Not found yet." };
      }
      state.customDomains = list.map((item, i) => (i === index ? next : item));
      await saveState(state);
      return { ok: true as const, state };
    });
    if (!result.ok) {
      sendJson(res, { ok: false, code: "not_found", error: result.error }, result.status);
      return;
    }
    sendJson(res, await view(result.state, who.accountId, who.repository, true));
  }),
);

customDomainsRouter.delete(
  "/api/repos/:owner/:name/domain",
  asyncHandler(async (req, res) => {
    const who = await allowed(req, res);
    if (!who) return;
    const result = await exclusive(async () => {
      const state = await loadState();
      if (state.repoOwners?.[who.repository] !== who.accountId) return notYours;
      const current = entryFor(state, who.accountId, who.repository);
      if (!current) return { ok: true as const, state };
      state.customDomains = (state.customDomains ?? []).filter((item) => item !== current);
      logAccount(state, { accountId: who.accountId, actorId: who.user.id, kind: "domain_removed", detail: `${who.repository}: ${current.domain}` });
      await saveState(state);
      console.log(`[domains] ${current.domain} removed from ${who.repository}`);
      return { ok: true as const, state };
    });
    if (!result.ok) {
      sendJson(res, { ok: false, code: "not_found", error: result.error }, result.status);
      return;
    }
    sendJson(res, await view(result.state, who.accountId, who.repository));
  }),
);

// ---------------- Admin ----------------

customDomainsRouter.get(
  "/api/admin/domains",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const state = await loadState();
    const domains = (state.customDomains ?? []).map((entry) => {
      const owner = state.users?.find((user) => user.id === entry.accountId);
      return {
        domain: entry.domain,
        repository: entry.repository,
        account: owner?.name || owner?.email || entry.accountId,
        verified: Boolean(entry.verifiedAt),
        verifiedAt: entry.verifiedAt ?? null,
        // Verified, but the repository has since moved to another account: not served.
        live: liveDomain(state.customDomains, state.repoOwners, entry.domain)?.accountId === entry.accountId,
        createdAt: entry.createdAt,
      };
    });
    sendJson(res, { ok: true, enabled: customDomainsOn(), domains });
  }),
);

customDomainsRouter.delete(
  "/api/admin/domains/:domain",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const raw = Array.isArray(req.params.domain) ? req.params.domain[0] : req.params.domain;
    const cleaned = cleanDomain(raw);
    if (!cleaned.ok) {
      sendJson(res, { ok: false, code: "invalid", error: cleaned.error }, 400);
      return;
    }
    const removed = await exclusive(async () => {
      const state = await loadState();
      const gone = (state.customDomains ?? []).filter((item) => item.domain === cleaned.domain);
      if (!gone.length) return 0;
      state.customDomains = (state.customDomains ?? []).filter((item) => item.domain !== cleaned.domain);
      for (const entry of gone) {
        logAccount(state, { accountId: entry.accountId, actorId: null, kind: "domain_removed", detail: `${entry.repository}: ${entry.domain} (by the Mayfly team)` });
      }
      await saveState(state);
      return gone.length;
    });
    if (!removed) {
      sendJson(res, { ok: false, code: "not_found", error: "No such domain." }, 404);
      return;
    }
    console.log(`[domains] admin removed ${cleaned.domain}`);
    sendJson(res, { ok: true, removed });
  }),
);

// ---------------- Certificate check for the web server in front of Mayfly ----------------

/**
 * Caddy's on-demand TLS asks here before getting a certificate for a name it hasn't seen. Yes only for
 * pr-<n>.<verified domain> where the repository has (or had) that pull request's preview, the domain's TXT record is
 * still there, and the feature is on; and for www.<Mayfly's own name> once its DNS record points here. Everything else,
 * and anyone not on this machine, gets 404.
 */
customDomainsRouter.get(
  "/api/domains/tls-check",
  asyncHandler(async (req, res) => {
    const no = () => sendJson(res, { ok: false }, 404);
    if (!fromThisMachine(req.socket.remoteAddress)) return no();
    if (await wwwPointsHere(req.query.domain, mayflyHostName())) {
      sendJson(res, { ok: true });
      return;
    }
    if (!customDomainsOn()) return no();
    const parsed = parsePreviewHost(req.query.domain);
    if (!parsed) return no();
    const state = await loadState();
    const entry = liveDomain(state.customDomains, state.repoOwners, parsed.domain);
    if (!entry) return no();
    const hasPreview = state.environments.some((env) => env.repository === entry.repository && env.prNumber === parsed.prNumber);
    if (!hasPreview) return no();
    if (!(await stillVerified(entry))) return no();
    sendJson(res, { ok: true });
  }),
);

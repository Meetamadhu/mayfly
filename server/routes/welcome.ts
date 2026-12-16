import express, { Router } from "express";
import { cookieFrom, USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { chosenSince, environmentsOf, ledgerOf, setLedger, usageOf } from "@/lib/ledger";
import { reposOf } from "@/lib/ownership";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { accountIdOf, teamMembers } from "@/lib/teams";
import { buildWelcomeSteps, nextWelcomeStep, welcomeComplete } from "@/lib/welcome";
import { viewingAs } from "../middleware/view-as";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * The welcome checklist on a client's Previews page (see src/lib/welcome.ts). Only the account owner gets it:
 * team members use the owner's account, and the admin has the setup guide instead.
 *   GET    /api/welcome        { show, steps, done, total, next }  (show is false for others, once hidden or all done)
 *   POST   /api/welcome/hide   hide it for this account (every device)
 *   DELETE /api/welcome/hide   show it again
 * Signed-out requests get 401. Changes must come from this site (Origin matches Host).
 */
export const welcomeRouter = Router();

function header(req: express.Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

/** The signed-in account owner's id; null for a team member; undefined (after a 401) when signed out. */
async function ownerOf(req: express.Request, res: express.Response): Promise<string | null | undefined> {
  const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  const state = userId ? await loadState() : null;
  if (!userId || !state?.users?.some((user) => user.id === userId)) {
    sendJson(res, { ok: false, code: "unauthorized", error: "Sign in first." }, 401);
    return undefined;
  }
  return accountIdOf(state.users, userId) === userId ? userId : null;
}

function hadPreview(state: State, id: string) {
  if (state.accounts?.[id]?.welcome?.previewAt) return true;
  if (environmentsOf(state, id).length > 0) return true;
  const usage = usageOf(state, id);
  if (usage && usage.awakeSeconds + usage.asleepSeconds > 0) return true;
  return (ledgerOf(state, id).billing?.spent ?? 0) > 0;
}

export function welcomeView(state: State, id: string) {
  const ledger = ledgerOf(state, id);
  const repositories = [...reposOf(state.repoOwners, id)].sort();
  const steps = buildWelcomeSteps({
    repositories,
    requested: (state.repoRequests ?? []).filter((item) => item.accountId === id).map((item) => item.repository),
    hadPreview: hadPreview(state, id),
    planChosen: chosenSince(ledger.plan) !== null,
    credited: ledger.billing?.credited ?? 0,
    chatAlerts: Boolean(ledger.chat?.discord || ledger.chat?.slack),
    teamMembers: teamMembers(state.users, id).length,
    pendingInvites: (state.teamInvites ?? []).filter((invite) => invite.ownerId === id).length,
  });
  const hidden = Boolean(ledger.welcome?.hiddenAt);
  const complete = welcomeComplete(steps);
  return {
    ok: true,
    show: !hidden && !complete,
    hidden,
    complete,
    steps,
    done: steps.filter((step) => step.done).length,
    total: steps.length,
    next: nextWelcomeStep(steps)?.id ?? null,
  };
}

welcomeRouter.get(
  "/api/welcome",
  asyncHandler(async (req, res) => {
    const id = await ownerOf(req, res);
    if (id === undefined) return;
    if (id === null) {
      sendJson(res, { ok: true, show: false, teamMember: true });
      return;
    }
    let state = await loadState();
    // Keep "first preview" ticked after its preview is cleaned up and the month's usage starts over.
    if (!state.accounts?.[id]?.welcome?.previewAt && hadPreview(state, id) && !viewingAs(req)) {
      state = await exclusive(async () => {
        const current = await loadState();
        const ledger = ledgerOf(current, id);
        if (!ledger.welcome?.previewAt) {
          setLedger(current, id, { welcome: { ...(ledger.welcome ?? {}), previewAt: new Date().toISOString() } });
          await saveState(current);
        }
        return current;
      });
    }
    sendJson(res, welcomeView(state, id));
  }),
);

async function setHidden(req: express.Request, res: express.Response, hidden: boolean) {
  if (!originMatchesHost(header(req))) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return;
  }
  const id = await ownerOf(req, res);
  if (id === undefined) return;
  if (id === null) {
    sendJson(res, { ok: false, code: "team_member", error: "Only the account owner has the welcome checklist." }, 403);
    return;
  }
  const state = await exclusive(async () => {
    const current = await loadState();
    const before = ledgerOf(current, id).welcome ?? {};
    const next = { ...before };
    if (hidden) next.hiddenAt = new Date().toISOString();
    else delete next.hiddenAt;
    setLedger(current, id, { welcome: next.hiddenAt || next.previewAt ? next : undefined });
    await saveState(current);
    return current;
  });
  sendJson(res, welcomeView(state, id));
}

welcomeRouter.post("/api/welcome/hide", asyncHandler(async (req, res) => setHidden(req, res, true)));
welcomeRouter.delete("/api/welcome/hide", asyncHandler(async (req, res) => setHidden(req, res, false)));

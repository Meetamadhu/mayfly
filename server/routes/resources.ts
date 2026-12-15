import { Router } from "express";
import { checkAdmin } from "@/lib/admin";
import { getDeployer } from "@/lib/deployer";
import { memoryAlertPercent, previewResources, serverResources } from "@/lib/resources";
import { getConfig } from "@/lib/config";
import { repoKey, reposOf } from "@/lib/ownership";
import { loadState } from "@/lib/store";
import { accountIdOf } from "@/lib/teams";
import type { DeploymentRecord } from "@/lib/types";
import { currentUser } from "./auth";
import { asyncHandler, sendJson } from "../lib/respond";

/** The previews this person may see numbers for: their own account's (or team's), and the demo. Admins see all. */
async function visibleTo(req: Parameters<typeof currentUser>[0], deployments: DeploymentRecord[]) {
  const demo = getConfig().demo;
  const isDemo = (d: DeploymentRecord) => Boolean(demo) && repoKey(d.repository) === repoKey(demo!.repository) && d.prNumber === demo!.prNumber;
  const user = await currentUser(req);
  if (!user) return deployments.filter(isDemo);
  const state = await loadState();
  const owned = new Set([...reposOf(state.repoOwners, accountIdOf(state.users, user.id))].map(repoKey));
  return deployments.filter((d) => isDemo(d) || owned.has(repoKey(d.repository)));
}

export const resourcesRouter = Router();

/**
 * CPU and memory: the per-preview numbers shown on the board's cards (keyed by deployment id; null when there's
 * nothing to measure, e.g. simulated previews). A client gets only their own previews' numbers (and the demo's), a
 * visitor only the demo's. Signed-in admins get every preview's and the server's own numbers.
 */
resourcesRouter.get(
  "/api/resources",
  asyncHandler(async (req, res) => {
    const header = (name: string): string | null => {
      const value = req.headers[name.toLowerCase()];
      if (Array.isArray(value)) return value[0] ?? null;
      return value ?? null;
    };
    const admin = checkAdmin({ method: req.method, header }) === null;

    const deployments = await getDeployer().list();
    const [byDeployment, server] = await Promise.all([
      previewResources(deployments),
      admin ? serverResources() : Promise.resolve(undefined),
    ]);
    let previews: Record<string, unknown> | null = null;
    if (byDeployment) {
      const shown = admin ? deployments : await visibleTo(req, deployments);
      const ids = new Set(shown.map((d) => d.deploymentId));
      previews = Object.fromEntries([...byDeployment].filter(([id]) => ids.has(id)));
    }
    sendJson(res, {
      ok: true,
      previews,
      ...(server ? { server: { ...server, alertPercent: memoryAlertPercent() } } : {}),
    });
  }),
);

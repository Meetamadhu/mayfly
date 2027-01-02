import { previewsHaveOwnPorts, previewsOnOwnHost } from "@/lib/preview-ports";
import { execFileSync } from "node:child_process";
import { renewSessions } from "./middleware/renew-sessions";
import { viewAs } from "./middleware/view-as";
import { adminTokenLocal } from "./middleware/admin-token-local";
import { noteForwardedWithoutTrust, trustProxySetting } from "./lib/trust-proxy";
import { apiNotFound, freshPages, siteHeaders } from "./middleware/site-headers";
import type { Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { adminRouter } from "./routes/admin";
import { authRouter } from "./routes/auth";
import { userTwoStepRouter } from "./routes/user-two-step";
import { emailCodeRouter } from "./routes/email-code";
import { accountsAdminRouter } from "./routes/accounts-admin";
import { repoRequestsRouter } from "./routes/repo-requests";
import { repoVarsRouter } from "./routes/repo-vars";
import { customDomainsRouter } from "./routes/custom-domains";
import { teamsRouter } from "./routes/teams";
import { backupsRouter } from "./routes/backups";
import { wellKnownRouter } from "./routes/well-known";
import { environmentsRouter } from "./routes/environments";
import { eventsRouter } from "./routes/events";
import { feedbackRouter } from "./routes/feedback";
import { contactRouter } from "./routes/contact";
import { analyticsRouter } from "./routes/analytics";
import { announcementsRouter } from "./routes/announcements";
import { chatRouter } from "./routes/chat";
import { countServerErrors } from "./middleware/count-errors";
import { flushStats } from "@/lib/site-stats-store";
import { siteRouter } from "./routes/site";
import { backRouter } from "./routes/back";
import { healthRouter } from "./routes/health";
import { opsRouter } from "./routes/ops";
import { policyRouter } from "./routes/policy";
import { previewPortFirst, previewRouter } from "./routes/preview";
import { previewsRouter } from "./routes/previews";
import { previewSettingsRouter } from "./routes/preview-settings";
import { costControlRouter } from "./routes/cost-control";
import { planRouter } from "./routes/plan";
import { billingRouter } from "./routes/billing";
import { promoCodesRouter } from "./routes/promo-codes";
import { chatAlertsRouter } from "./routes/chat-alerts";
import { welcomeRouter } from "./routes/welcome";
import { sleepScheduleRouter } from "./routes/sleep-schedule";
import { previewAccessRouter } from "./routes/preview-access";
import { resourcesRouter } from "./routes/resources";
import { previewLogsRouter } from "./routes/preview-logs";
import { webhooksRouter } from "./routes/webhooks";
import { sendJson } from "./lib/respond";

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "0.0.0.0";
const dev = process.argv.includes("--dev");

function removePreviewContainers() {
  const stdout = execFileSync("docker", ["ps", "-q", "--filter", "label=mayfly.preview=1"], {
    timeout: 2000,
    encoding: "utf8",
    windowsHide: true,
  });
  const ids = stdout.trim().split(/\s+/).filter(Boolean);
  if (ids.length === 0) return;
  execFileSync("docker", ["rm", "-f", ...ids], { timeout: 2500, windowsHide: true });
}

function listenForShutdown(httpServer: Server) {
  const marker = globalThis as unknown as { __mayflyShutdown?: boolean };
  if (marker.__mayflyShutdown) return;
  marker.__mayflyShutdown = true;

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    if (process.env.PREVIEW_RUNTIME === "docker") {
      try {
        removePreviewContainers();
      } catch (error) {
        console.error("Could not remove preview containers", error instanceof Error ? error.message : error);
      }
    }
    // Website counts are saved every few seconds: save the newest ones now, and any that come in while closing.
    void flushStats();
    httpServer.close(() => {
      void flushStats().finally(() => process.exit(0));
    });
    setTimeout(() => {
      process.exit(0);
    }, 5000).unref();
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

async function startBackgroundWork() {
  // Skip a second run if tsx/HMR reloads this module in --dev.
  const marker = globalThis as unknown as { __mayflyBooted?: boolean };
  if (marker.__mayflyBooted) return;
  marker.__mayflyBooted = true;

  // Read the saved state once before taking requests, so ended sign-ins (session versions) are known from the start.
  const { loadState } = await import("@/lib/store");
  await loadState();
  const { getConfig } = await import("@/lib/config");
  getConfig(); // Warns once about invalid PREVIEW_SLEEP_RULES entries.
  const { loadPolicy, removeOrphanPreviewContainers, restorePreviews } = await import("@/lib/lifecycle");
  const { startReaperLoop } = await import("@/lib/reaper-loop");
  // Restored previews start their gates with the saved sleep times, so load the policy first.
  await loadPolicy();
  await removeOrphanPreviewContainers();
  await restorePreviews();
  startReaperLoop();
  // CPU and memory every 30 seconds, for the charts on each preview's Usage tab (kept two hours, in memory).
  const { startUsageHistory } = await import("@/lib/usage-history");
  startUsageHistory();
  // With the GitHub App set up, every repository it's installed on may get previews: read that list now and
  // every few minutes.
  const { startInstalledRepositoriesRefresh } = await import("@/lib/github-app");
  startInstalledRepositoriesRefresh();
  // An announcement that a restart cut short carries on with the people still to come.
  const { startAnnouncer } = await import("./lib/announcer");
  startAnnouncer();
  // A restart nobody asked for usually means a crash, so say when Mayfly comes up.
  const { sendAlert } = await import("@/lib/alerts");
  void sendAlert("started", "started up", [
    "Expected after an update or a server restart. Otherwise it may have crashed: check the server log.",
  ]);
}

async function main() {
  // Production must not depend on the host having set NODE_ENV.
  if (!dev) {
    (process.env as NodeJS.ProcessEnv & { NODE_ENV: string }).NODE_ENV = "production";
  }

  // The website's pages (About, Blog, Careers…) read their content through this, in this same process.
  const { loadPublicSite } = await import("@/lib/site-store");
  (globalThis as unknown as { __mayflySiteBridge?: typeof loadPublicSite }).__mayflySiteBridge = loadPublicSite;

  const { default: next } = await import("next");
  const app = next({ dev });
  await app.prepare();
  const handle = app.getRequestHandler();

  const server = express();
  server.disable("x-powered-by");
  // Behind a proxy (deploy/aws sets TRUST_PROXY=loopback; other hosts set the number of proxies), read the visitor's
  // address and https from X-Forwarded-*, so rate limits count each visitor and previews are told the real protocol.
  const trustProxy = trustProxySetting();
  if (trustProxy !== null) server.set("trust proxy", trustProxy);
  server.use((req: Request, _res: Response, next: NextFunction) => {
    noteForwardedWithoutTrust(req.headers, trustProxy !== null);
    next();
  });

  // A preview's own port (PREVIEW_OWN_PORTS=1) belongs entirely to the preview: checked before anything else.
  server.use(adminTokenLocal);
  server.use(previewPortFirst);
  // Browser protections on Mayfly's own pages and API (preview apps under /p/ are left alone).
  server.use(siteHeaders);
  server.use(countServerErrors);
  // API + preview proxy live on Express. Mount before the Next.js catch-all.
  server.use(renewSessions);
  // After renewSessions, so the admin's own sign-in is what gets renewed, never the client's they're viewing as.
  server.use(viewAs);
  server.use(wellKnownRouter);
  server.use(healthRouter);
  server.use(opsRouter);
  server.use(adminRouter);
  server.use(authRouter);
  server.use(userTwoStepRouter);
  server.use(emailCodeRouter);
  server.use(accountsAdminRouter);
  server.use(teamsRouter);
  server.use(repoRequestsRouter);
  server.use(repoVarsRouter);
  server.use(customDomainsRouter);
  server.use(backupsRouter);
  server.use(previewLogsRouter);
  server.use(environmentsRouter);
  server.use(webhooksRouter);
  server.use(eventsRouter);
  server.use(previewsRouter);
  server.use(previewSettingsRouter);
  server.use(costControlRouter);
  server.use(planRouter);
  server.use(promoCodesRouter);
  server.use(billingRouter);
  server.use(chatAlertsRouter);
  server.use(welcomeRouter);
  server.use(sleepScheduleRouter);
  server.use(feedbackRouter);
  server.use(contactRouter);
  server.use(analyticsRouter);
  server.use(announcementsRouter);
  server.use(chatRouter);
  server.use(siteRouter);
  server.use(backRouter);
  server.use(policyRouter);
  server.use(resourcesRouter);
  server.use(previewAccessRouter);
  server.use(previewRouter);
  // Every API route is above: anything else under /api is an address that doesn't exist.
  server.use("/api", apiNotFound);
  server.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof err === "object" && err !== null
        ? Number(
            "status" in err
              ? (err as { status?: unknown }).status
              : "statusCode" in err
                ? (err as { statusCode?: unknown }).statusCode
                : NaN,
          )
        : NaN;
    if (Number.isInteger(status) && status >= 400 && status <= 499) {
      const message =
        err instanceof Error && err.message.trim() ? err.message : "Request error.";
      sendJson(res, { ok: false, error: message }, status);
      return;
    }
    console.error(err);
    sendJson(res, { ok: false, code: "internal", error: "Internal error." }, 500);
  });

  // Pages stay in the App Router for now.
  server.use(freshPages);
  server.use((req, res) => {
    void handle(req, res);
  });

  await startBackgroundWork();

  const httpServer = await new Promise<Server>((resolve, reject) => {
    const listening = server.listen(port, host, () => resolve(listening));
    listening.on("error", reject);
  });

  listenForShutdown(httpServer);
  console.log(`Mayfly ready on http://${host}:${port} (${dev ? "dev" : "production"})`);
  if (!dev && !process.env.MAYFLY_SESSION_SECRET?.trim()) {
    console.warn(
      "Warning: MAYFLY_SESSION_SECRET isn't set, so sign-in cookies are signed with another secret. Set it to a long random value (deploy/aws/setup.sh does this).",
    );
  }
  const adminToken = (process.env.MAYFLY_ADMIN_TOKEN ?? "").trim();
  if (!dev && adminToken && adminToken.length < 32) {
    console.warn(
      "Warning: MAYFLY_ADMIN_TOKEN is shorter than 32 characters, so it could be guessed. Use a long random value (openssl rand -hex 32).",
    );
  }
  if (previewsHaveOwnPorts() && !previewsOnOwnHost()) {
    console.warn(
      "Warning: previews with their own address share Mayfly's host name, so their scripts can plant cookies Mayfly reads. Set PREVIEW_HOST to a host name on another domain (deploy/aws/setup.sh does this for sslip.io).",
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

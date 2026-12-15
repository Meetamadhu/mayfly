import { getDeployer } from "./deployer";
import { repoKey } from "./ownership";
import { previewResources, type PreviewResources } from "./resources";
import type { DeploymentRecord } from "./types";

/**
 * CPU and memory over time, for the charts on a preview's Usage tab. Every 30 seconds Mayfly reads each awake
 * preview's numbers (the same reading the cards show) and keeps the last two hours in memory, per pull request, so
 * a rebuild doesn't start the chart over. An asleep preview gets no readings, which shows as a gap. Nothing is
 * written to disk; a restart starts the charts again.
 */

export const SAMPLE_EVERY_MS = 30_000;
export const HISTORY_MS = 2 * 60 * 60 * 1000;
const MAX_SAMPLES = Math.ceil(HISTORY_MS / SAMPLE_EVERY_MS) + 4;

export interface UsageSample {
  /** Unix time in ms. */
  t: number;
  cpuPercent: number;
  memUsedBytes: number;
  memLimitBytes: number | null;
}

interface HistoryHolder {
  byPreview: Map<string, UsageSample[]>;
  started: boolean;
}

function holder(): HistoryHolder {
  const g = globalThis as unknown as { __mayflyUsageHistory?: HistoryHolder };
  g.__mayflyUsageHistory ??= { byPreview: new Map(), started: false };
  return g.__mayflyUsageHistory;
}

export function historyKey(repository: string, prNumber: number) {
  return `${repoKey(repository)}#${prNumber}`;
}

/** Adds one round of readings, and drops readings older than two hours. */
export function recordUsage(deployments: DeploymentRecord[], readings: Map<string, PreviewResources>, now = Date.now()) {
  const map = holder().byPreview;
  for (const deployment of deployments) {
    const reading = readings.get(deployment.deploymentId);
    if (!reading) continue;
    const key = historyKey(deployment.repository, deployment.prNumber);
    const list = map.get(key) ?? [];
    list.push({ t: now, cpuPercent: reading.cpuPercent, memUsedBytes: reading.memUsedBytes, memLimitBytes: reading.memLimitBytes });
    if (list.length > MAX_SAMPLES) list.splice(0, list.length - MAX_SAMPLES);
    map.set(key, list);
  }
  for (const [key, list] of map) {
    while (list.length > 0 && now - list[0].t > HISTORY_MS) list.shift();
    if (list.length === 0) map.delete(key);
  }
}

/** The last two hours of readings for one pull request's preview, oldest first. */
export function usageHistory(repository: string, prNumber: number, now = Date.now()): UsageSample[] {
  const list = holder().byPreview.get(historyKey(repository, prNumber)) ?? [];
  return list.filter((sample) => now - sample.t <= HISTORY_MS);
}

/** Starts the 30-second readings. Safe to call more than once. */
export function startUsageHistory() {
  const h = holder();
  if (h.started) return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  h.started = true;
  const tick = async () => {
    try {
      const deployments = await getDeployer().list();
      if (deployments.length === 0) return;
      const readings = await previewResources(deployments);
      if (readings) recordUsage(deployments, readings);
    } catch {
      // A missed reading is a gap in the chart, nothing more.
    }
  };
  const timer = setInterval(() => void tick(), SAMPLE_EVERY_MS);
  timer.unref?.();
  void tick();
}

/** Tests only. */
export function resetUsageHistoryForTests() {
  holder().byPreview.clear();
}

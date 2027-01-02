import path from "node:path";
import { asStats, type SiteStats } from "./site-stats";
import { dataDir, readJson, writeJson } from "./store";
import { mayflyDatabase, usesMongo } from "./store-mongo";

/**
 * Where the website's numbers are kept: data/site-stats.json, or with MongoDB a "stats" document beside the website's
 * content. They stay out of Mayfly's main state, which would otherwise be rewritten on every visit.
 *
 * Counting happens in memory and is saved a few seconds later, so a busy minute is a handful of writes. Like the
 * website's content (site-store.ts), this expects one Mayfly to serve the website. A crash can lose the last few seconds.
 */

const SAVE_AFTER_MS = 15_000;
const memory = globalThis as unknown as { __mayflyStats?: { stats: Promise<SiteStats> | null; changed: boolean; timer: NodeJS.Timeout | null; saving: Promise<void> } };
const kept = (memory.__mayflyStats ??= { stats: null, changed: false, timer: null, saving: Promise.resolve() });

const statsFile = () => path.join(dataDir(), "site-stats.json");

// The names of pages and sites can hold dots, which MongoDB reads as paths, so the numbers are saved there as JSON text.
type StatsDoc = { _id: string; json: string; updatedAt: Date };

async function readStored(): Promise<SiteStats> {
  if (usesMongo()) {
    const doc = await (await mayflyDatabase()).collection<StatsDoc>("site").findOne({ _id: "stats" });
    return asStats(doc ? JSON.parse(doc.json) : null);
  }
  return asStats(await readJson<unknown>(statsFile(), null));
}

async function writeStored(stats: SiteStats) {
  if (usesMongo()) {
    await (await mayflyDatabase())
      .collection<StatsDoc>("site")
      .replaceOne({ _id: "stats" }, { json: JSON.stringify(stats), updatedAt: new Date() }, { upsert: true });
    return;
  }
  await writeJson(statsFile(), stats);
}

export function loadStats(): Promise<SiteStats> {
  kept.stats ??= readStored().catch((error) => {
    // Try again next time, rather than starting from nothing and saving that over the real numbers.
    kept.stats = null;
    throw error;
  });
  return kept.stats;
}

/** Counting must never get in the way of the page or request being counted, so a problem is only logged. */
export async function changeStats(change: (stats: SiteStats) => void) {
  try {
    change(await loadStats());
    kept.changed = true;
    if (!kept.timer) {
      kept.timer = setTimeout(() => void flushStats(), SAVE_AFTER_MS);
      kept.timer.unref();
    }
  } catch (error) {
    console.error("Could not count website numbers", error instanceof Error ? error.message : error);
  }
}

/** Saves what has been counted. Saves go one after another, so an older one never lands on top of a newer one. */
export function flushStats(): Promise<void> {
  if (kept.timer) clearTimeout(kept.timer);
  kept.timer = null;
  kept.saving = kept.saving.then(async () => {
    if (!kept.changed || !kept.stats) return;
    kept.changed = false;
    try {
      await writeStored(await kept.stats);
    } catch (error) {
      kept.changed = true;
      console.error("Could not save website numbers", error instanceof Error ? error.message : error);
    }
  });
  return kept.saving;
}

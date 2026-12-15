import { maskLines, secretValues } from "./log-mask";

/**
 * Live build logs. While Mayfly builds a preview, each line of output (downloading the code, then `docker build`)
 * is masked and kept here in memory, so the preview's team can watch it arrive on the Logs tab. The newest build of
 * each preview is kept until the next one starts (or Mayfly restarts); a failed build's last lines also stay on the
 * preview as before.
 */

export const BUILD_FEED_LINES = 1000;
const FEED_KEEP_MS = 6 * 60 * 60 * 1000;
const MAX_FEEDS = 200;

export interface FeedLine {
  /** Counts up from 1 for each build, so a listener can tell which lines it already has. */
  n: number;
  text: string;
}

export interface BuildFeed {
  startedAt: number;
  endedAt: number | null;
  /** null while the build runs. */
  ok: boolean | null;
  lines: FeedLine[];
  next: number;
}

type Listener = (event: { kind: "line"; line: FeedLine } | { kind: "end"; ok: boolean } | { kind: "reset" }) => void;

interface FeedHolder {
  feeds: Map<string, BuildFeed & { known: string[]; listeners: Set<Listener> }>;
}

function holder(): FeedHolder {
  const g = globalThis as unknown as { __mayflyBuildFeeds?: FeedHolder };
  g.__mayflyBuildFeeds ??= { feeds: new Map() };
  return g.__mayflyBuildFeeds;
}

function prune(now: number) {
  const feeds = holder().feeds;
  for (const [id, feed] of feeds) {
    if (feed.endedAt !== null && now - feed.endedAt > FEED_KEEP_MS && feed.listeners.size === 0) feeds.delete(id);
  }
  // Oldest first (a Map keeps insertion order); never drop a build that is still running.
  for (const [id, feed] of feeds) {
    if (feeds.size <= MAX_FEEDS) break;
    if (feed.endedAt !== null) feeds.delete(id);
  }
}

/** A build of this preview has started: forget the last one's lines. `known` are values to hide (build variables). */
export function startBuildFeed(envId: string, known: Record<string, string> = {}, now = Date.now()) {
  prune(now);
  const feeds = holder().feeds;
  const listeners = feeds.get(envId)?.listeners ?? new Set<Listener>();
  feeds.delete(envId);
  feeds.set(envId, { startedAt: now, endedAt: null, ok: null, lines: [], next: 1, known: secretValues(Object.values(known)), listeners });
  for (const listener of listeners) listener({ kind: "reset" });
}

/** Adds lines to the preview's running build, masked. Does nothing when no build is being watched for it. */
export function pushBuildLines(envId: string, lines: string[]) {
  const feed = holder().feeds.get(envId);
  if (!feed || feed.endedAt !== null) return;
  for (const text of maskLines(lines.filter((line) => line.trim()), feed.known)) {
    const line = { n: feed.next++, text };
    feed.lines.push(line);
    for (const listener of feed.listeners) listener({ kind: "line", line });
  }
  if (feed.lines.length > BUILD_FEED_LINES) feed.lines.splice(0, feed.lines.length - BUILD_FEED_LINES);
}

export function endBuildFeed(envId: string, ok: boolean, now = Date.now()) {
  const feed = holder().feeds.get(envId);
  if (!feed || feed.endedAt !== null) return;
  feed.endedAt = now;
  feed.ok = ok;
  for (const listener of feed.listeners) listener({ kind: "end", ok });
}

/** The preview's newest build log, or null when Mayfly hasn't built it since it started. */
export function buildFeed(envId: string): BuildFeed | null {
  const feed = holder().feeds.get(envId);
  if (!feed) return null;
  return { startedAt: feed.startedAt, endedAt: feed.endedAt, ok: feed.ok, lines: [...feed.lines], next: feed.next };
}

/**
 * Hear about new lines, the end of the build and new builds of this preview. Listening before any build exists is
 * allowed (a feed with no lines is made, so the listener hears the build when it starts). Returns the stop function.
 */
export function watchBuildFeed(envId: string, listener: Listener) {
  const feeds = holder().feeds;
  let feed = feeds.get(envId);
  if (!feed) {
    feed = { startedAt: 0, endedAt: 0, ok: null, lines: [], next: 1, known: [], listeners: new Set() };
    feeds.set(envId, feed);
  }
  feed.listeners.add(listener);
  return () => {
    feeds.get(envId)?.listeners.delete(listener);
  };
}

/**
 * New lines from the gate's app log. The gate keeps its last few hundred lines and counts every line it has kept
 * (`seq`), so the lines after `since` are the last (seq - since) of them. A gate from before the count existed
 * reports none; then the new lines are found by where the last line already sent shows up again.
 */
export function newGateLines(
  current: { lines: string[]; seq?: number },
  previous: { seq: number | null; lines: string[] } | null,
): { lines: string[]; reset: boolean } {
  if (!previous) return { lines: current.lines, reset: true };
  if (typeof current.seq === "number" && previous.seq !== null) {
    if (current.seq < previous.seq) return { lines: current.lines, reset: true }; // The gate restarted.
    const added = current.seq - previous.seq;
    return { lines: added === 0 ? [] : current.lines.slice(Math.max(0, current.lines.length - added)), reset: false };
  }
  // No count: line up the end of what was sent with the new list.
  const before = previous.lines;
  if (before.length === 0) return { lines: current.lines, reset: false };
  for (let overlap = Math.min(before.length, current.lines.length); overlap > 0; overlap--) {
    let same = true;
    for (let i = 0; i < overlap && same; i++) {
      if (before[before.length - overlap + i] !== current.lines[i]) same = false;
    }
    if (same) return { lines: current.lines.slice(overlap), reset: false };
  }
  return { lines: current.lines, reset: true };
}

/** Tests only. */
export function resetBuildFeedsForTests() {
  holder().feeds.clear();
}

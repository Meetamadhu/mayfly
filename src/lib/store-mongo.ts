import { asStoredSettings } from "./preview-settings-shape";
import { asStoredPlan } from "./plans";
import { asBilling } from "./billing";
import { asMessages } from "./contact";
import { asLoginLinks, asUsers, notePausedAccounts } from "./accounts";
import { asAdminSessionVersion, noteAdminSessionVersion, noteAdminTwoStep } from "./admin";
import { asTeamInvites } from "./teams";
import { asResetLinks } from "./reset-links";
import { asDeletedAccounts } from "./deleted-accounts";
import { asRepoOwners } from "./ownership";
import { asRepoRequests } from "./repo-requests";
import { asPromoCodes } from "./promo-codes";
import { asCustomDomains } from "./custom-domains";
import { asAccounts } from "./ledger";
import { asInvoiceCounters, asInvoiceSettings } from "./invoices";
import { asAccountLog } from "./account-log";
import { asAdminTwoStep, asAdminTwoStepPending, openSecret } from "./two-step";
import { asBudget } from "./budget";
import { asSchedules } from "./schedule";
import { asReportState } from "./weekly-report";
import { asRepoUsage } from "./usage-shape";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import net from "node:net";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { MongoClient, type Collection, type Db, type Filter } from "mongodb";
import type { State } from "./store";
import { asStoredPolicy } from "./policy";

// Far regions (e.g. Codespaces) often need >250 ms to the first address Node tries.
net.setDefaultAutoSelectFamilyAttemptTimeout(2000);

const STATE_ID = "state";
const LOCK_TTL_MS = 30_000;
const LOCK_RETRY_MS = 100;
const LOCK_GIVE_UP_MS = 15_000;

type MongoStore = {
  state: State;
  dirty: boolean;
  owner: string;
};

type StateDoc = {
  _id: string;
  data: unknown;
  updatedAt: Date;
  /** Set once, when the state was copied in from data/state.json. */
  importedFrom?: string;
};

type LockDoc = {
  _id: string;
  owner: string | null;
  expiresAt: Date;
};

const mongoAls = new AsyncLocalStorage<MongoStore>();

let client: MongoClient | undefined;
let clientReady: Promise<MongoClient> | undefined;

function mongoUri() {
  return (process.env.MONGODB_URI ?? "").trim();
}

/** True when board/admin state should use MongoDB. Never log the URI. */
export function usesMongo() {
  return Boolean(mongoUri());
}

/** The size-weighted totals, when present and valid. */
function weightedOf(raw: Record<string, unknown>) {
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return {
    ...(ok(raw.awakeWeighted) ? { awakeWeighted: raw.awakeWeighted } : {}),
    ...(ok(raw.asleepWeighted) ? { asleepWeighted: raw.asleepWeighted } : {}),
  };
}

function asUsageDay(value: unknown): import("./types").UsageDay | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.asleepSeconds !== "number" || !Number.isFinite(raw.asleepSeconds) || raw.asleepSeconds < 0) {
    return null;
  }
  if (typeof raw.awakeSeconds !== "number" || !Number.isFinite(raw.awakeSeconds) || raw.awakeSeconds < 0) {
    return null;
  }
  const repos = asRepoUsage(raw.repos);
  return { asleepSeconds: raw.asleepSeconds, awakeSeconds: raw.awakeSeconds, ...weightedOf(raw), ...(repos ? { repos } : {}) };
}

function asUsageDays(value: unknown): Record<string, import("./types").UsageDay> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const days: Record<string, import("./types").UsageDay> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const day = asUsageDay(entry);
    if (day) days[key] = day;
  }
  return days;
}

function asUsage(value: unknown): import("./types").UsageMonth | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.month !== "string" || !/^\d{4}-\d{2}$/.test(raw.month)) return undefined;
  if (typeof raw.asleepSeconds !== "number" || !Number.isFinite(raw.asleepSeconds) || raw.asleepSeconds < 0) {
    return undefined;
  }
  if (typeof raw.awakeSeconds !== "number" || !Number.isFinite(raw.awakeSeconds) || raw.awakeSeconds < 0) {
    return undefined;
  }
  if (typeof raw.lastSampleAt !== "string" || !Number.isFinite(Date.parse(raw.lastSampleAt))) return undefined;
  const days = asUsageDays(raw.days);
  return {
    month: raw.month,
    asleepSeconds: raw.asleepSeconds,
    awakeSeconds: raw.awakeSeconds,
    ...weightedOf(raw),
    lastSampleAt: raw.lastSampleAt,
    ...(days ? { days } : {}),
  };
}

function asState(value: unknown): State {
  if (!value || typeof value !== "object") return { environments: [] };
  const environments = (value as State).environments;
  if (!Array.isArray(environments)) return { environments: [] };
  const usage = asUsage((value as State).usage);
  const policy = asStoredPolicy((value as State).policy);
  const previewSettings = asStoredSettings((value as State).previewSettings);
  const plan = asStoredPlan((value as State).plan);
  const billing = asBilling((value as State).billing);
  const budget = asBudget((value as State).budget);
  const schedules = asSchedules((value as State).schedules);
  const reports = asReportState((value as State).reports);
  const messages = asMessages((value as State).messages);
  const users = asUsers((value as State).users);
  notePausedAccounts(users);
  const loginLinks = asLoginLinks((value as State).loginLinks);
  const teamInvites = asTeamInvites((value as State).teamInvites);
  const resetLinks = asResetLinks((value as State).resetLinks);
  const deletedAccounts = asDeletedAccounts((value as State).deletedAccounts);
  const repoOwners = asRepoOwners((value as State).repoOwners);
  const repoRequests = asRepoRequests((value as State).repoRequests);
  const accounts = asAccounts((value as State).accounts);
  const invoiceSettings = asInvoiceSettings((value as State).invoiceSettings);
  const invoiceCounters = asInvoiceCounters((value as State).invoiceCounters);
  const accountLog = asAccountLog((value as State).accountLog);
  const adminTwoStep = asAdminTwoStep((value as State).adminTwoStep);
  const adminTwoStepPending = asAdminTwoStepPending((value as State).adminTwoStepPending);
  const adminSessionVersion = asAdminSessionVersion((value as State).adminSessionVersion);
  noteAdminSessionVersion(adminSessionVersion);
  noteAdminTwoStep(Boolean(adminTwoStep), adminTwoStep ? openSecret(adminTwoStep.secret) : null);
  const customDomains = asCustomDomains((value as State).customDomains);
  const promoCodes = asPromoCodes((value as State).promoCodes);
  return {
    environments,
    ...(usage ? { usage } : {}),
    ...(policy ? { policy } : {}),
    ...(previewSettings ? { previewSettings } : {}),
    ...(plan ? { plan } : {}),
    ...(billing ? { billing } : {}),
    ...(budget ? { budget } : {}),
    ...(schedules ? { schedules } : {}),
    ...(reports ? { reports } : {}),
    ...(messages ? { messages } : {}),
    ...(users ? { users } : {}),
    ...(loginLinks ? { loginLinks } : {}),
    ...(teamInvites ? { teamInvites } : {}),
    ...(resetLinks ? { resetLinks } : {}),
    ...(deletedAccounts && deletedAccounts.length ? { deletedAccounts } : {}),
    ...(repoOwners ? { repoOwners } : {}),
    ...(repoRequests && repoRequests.length ? { repoRequests } : {}),
    ...(accounts ? { accounts } : {}),
    ...(invoiceSettings ? { invoiceSettings } : {}),
    ...(invoiceCounters ? { invoiceCounters } : {}),
    ...(accountLog && accountLog.length ? { accountLog } : {}),
    ...(adminTwoStep ? { adminTwoStep } : {}),
    ...(adminTwoStepPending ? { adminTwoStepPending } : {}),
    ...(adminSessionVersion ? { adminSessionVersion } : {}),
    ...(customDomains && customDomains.length ? { customDomains } : {}),
    ...(promoCodes && promoCodes.length ? { promoCodes } : {}),
  };
}

async function getClient(): Promise<MongoClient> {
  const uri = mongoUri();
  if (!uri) throw new Error("MONGODB_URI is not set");
  if (client) return client;
  if (!clientReady) {
    clientReady = (async () => {
      const next = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
      await next.connect();
      client = next;
      return next;
    })().catch((error) => {
      clientReady = undefined;
      throw error;
    });
  }
  return clientReady;
}

async function db(): Promise<Db> {
  return (await getClient()).db("mayfly");
}

/** Mayfly's own database, for data kept outside the state document (the website's content, site-store.ts). */
export async function mayflyDatabase(): Promise<Db> {
  return db();
}

/** MongoDB keeps a document under 16 MB; the state is one document, so a bigger file can't be moved in. */
const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
const DUPLICATE_KEY = 11000;

/** The file Mayfly used before MongoDB (same place as store.ts's dataDir, without importing it). */
export function fileStatePath() {
  // The comment stops Next from tracing the whole project because of process.cwd() (build warning).
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "state.json");
}

/**
 * Mayfly's first start on MongoDB: if the database has no saved state yet and data/state.json exists, the file is
 * copied in once. State already in MongoDB is never overwritten, and the file is left as it was, so taking
 * MONGODB_URI out goes back to it. A file that can't be read stops the move with a clear error instead of starting
 * with an empty board that would then never be filled.
 */
export async function importFileState(col: Collection<StateDoc>, file = fileStatePath()): Promise<"imported" | "exists" | "no-file"> {
  if (await col.findOne({ _id: STATE_ID }, { projection: { _id: 1 } })) return "exists";
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    return "no-file";
  }
  if (size > MAX_IMPORT_BYTES) {
    throw new Error(
      `data/state.json is ${(size / 1024 / 1024).toFixed(1)} MB, too big to move into MongoDB as one document (15 MB at most). Remove old previews first, or keep using the file.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw new Error("data/state.json couldn't be read, so it wasn't moved into MongoDB. Restore a backup into it, or move it aside to start empty.");
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { environments?: unknown }).environments)) {
    throw new Error("data/state.json doesn't look like Mayfly's saved state, so it wasn't moved into MongoDB.");
  }
  const data = asState(parsed);
  try {
    await col.insertOne({ _id: STATE_ID, data, updatedAt: new Date(), importedFrom: "data/state.json" });
  } catch (error) {
    // Another Mayfly process moved it in at the same moment: theirs stands.
    if ((error as { code?: number }).code === DUPLICATE_KEY) return "exists";
    throw error;
  }
  console.log(
    `Moved Mayfly's saved state from data/state.json into MongoDB (${data.environments.length} preview record(s)). The file is kept as it was.`,
  );
  return "imported";
}

let fileImport: Promise<unknown> | undefined;

async function stateCollection(): Promise<Collection<StateDoc>> {
  const col = (await db()).collection<StateDoc>("state");
  // Once per process; tried again on the next read if it failed.
  fileImport ??= importFileState(col).catch((error) => {
    fileImport = undefined;
    throw error;
  });
  await fileImport;
  return col;
}

async function locksCollection(): Promise<Collection<LockDoc>> {
  return (await db()).collection<LockDoc>("locks");
}

async function readStateDoc(): Promise<State> {
  const col = await stateCollection();
  const doc = await col.findOne({ _id: STATE_ID });
  return asState(doc?.data);
}

async function writeStateDoc(state: State): Promise<void> {
  const next = asState(state);
  const col = await stateCollection();
  await col.updateOne(
    { _id: STATE_ID },
    { $set: { data: next, updatedAt: new Date() } },
    { upsert: true },
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireLock(owner: string): Promise<void> {
  const locks = await locksCollection();
  const deadline = Date.now() + LOCK_GIVE_UP_MS;
  while (Date.now() < deadline) {
    const now = new Date();
    try {
      const filter: Filter<LockDoc> = {
        _id: STATE_ID,
        $or: [{ owner: null }, { expiresAt: { $lt: now } }],
      };
      const result = await locks.findOneAndUpdate(
        filter,
        {
          $set: {
            owner,
            expiresAt: new Date(now.getTime() + LOCK_TTL_MS),
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (result && result.owner === owner) return;
    } catch {
      // Upsert races on first create can throw duplicate key — retry.
    }
    await sleep(LOCK_RETRY_MS);
  }
  throw new Error("Could not acquire the Mayfly state lock within 15 seconds.");
}

async function releaseLock(owner: string): Promise<void> {
  const locks = await locksCollection();
  await locks.updateOne({ _id: STATE_ID, owner }, { $set: { owner: null } });
}

/** Read state. Inside exclusive(), returns the locked snapshot. */
export async function loadStateMongo(): Promise<State> {
  const held = mongoAls.getStore();
  if (held) return asState(held.state);
  return readStateDoc();
}

/** Write state. Inside exclusive(), updates the locked snapshot; flushed when the lock is released. */
export async function saveStateMongo(state: State): Promise<void> {
  const next = asState(state);
  const held = mongoAls.getStore();
  if (held) {
    held.state = next;
    held.dirty = true;
    return;
  }

  await withMongoExclusive(async () => {
    await saveStateMongo(next);
  });
}

/**
 * Run read-modify-write under a MongoDB lease lock.
 * Nested calls reuse the held lock. The callback runs once.
 */
export async function withMongoExclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (mongoAls.getStore()) return fn();

  const owner = randomUUID();
  await acquireLock(owner);
  try {
    const state = await readStateDoc();
    const store: MongoStore = { state, dirty: false, owner };
    const result = await mongoAls.run(store, fn);
    if (store.dirty) await writeStateDoc(store.state);
    return result;
  } finally {
    await releaseLock(owner);
  }
}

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
import { asAccounts } from "./ledger";
import { asInvoiceCounters, asInvoiceSettings } from "./invoices";
import { asAccountLog } from "./account-log";
import { asAdminTwoStep, asAdminTwoStepPending, openSecret } from "./two-step";
import { asBudget } from "./budget";
import { asRepoUsage } from "./usage-shape";
import { asSchedules } from "./schedule";
import { asReportState } from "./weekly-report";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { asStoredPolicy } from "./policy";
import { asCustomDomains } from "./custom-domains";
import { loadStateMongo, saveStateMongo, usesMongo, withMongoExclusive } from "./store-mongo";

const locks = globalThis as unknown as Record<string, Promise<unknown> | undefined>;

export function createExclusive(key: string) {
  return function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const previous = locks[key] ?? Promise.resolve();
    const run = previous.then(fn, fn);
    locks[key] = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

const fileExclusive = createExclusive("__previewStateLock");

/**
 * Serialize read-modify-write of environment state.
 * JSON mode: in-process queue. MongoDB mode: lease lock on the state document.
 */
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (usesMongo()) return withMongoExclusive(fn);
  return fileExclusive(fn);
}

export interface State {
  environments: import("./types").Environment[];
  usage?: import("./types").UsageMonth;
  policy?: import("./policy").PreviewPolicy;
  /** Settings for each repository's previews: size and (encrypted) environment variables. */
  previewSettings?: import("./preview-settings-shape").PreviewSettings;
  /** The plan picked on the pricing page (a demo: no payment). Unset means the default plan. */
  plan?: import("./plans").StoredPlan;
  /** Prepaid credit for Pay as you go and the Razorpay orders that added it. */
  billing?: import("./billing").Billing;
  /** The monthly spending limit, and which alerts have been sent for it. */
  budget?: import("./budget").BudgetSettings;
  /** Awake hours per repository. */
  schedules?: import("./schedule").ScheduleSettings;
  /** Which weekly summary was sent last. */
  reports?: import("./weekly-report").ReportState;
  /** Messages from the Contact us page, newest first. */
  messages?: import("./contact").ContactMessage[];
  /** People who sign in with GitHub or an email link. */
  users?: import("./accounts").User[];
  /** Unused one-time email sign-in links (hashes only). */
  loginLinks?: import("./accounts").LoginLink[];
  /** Pending invites to join a client's team (hashed tokens). */
  teamInvites?: import("./teams").TeamInvite[];
  /** One-time password reset links an admin made (hashed tokens). */
  resetLinks?: import("./reset-links").ResetLink[];
  /** Accounts that were deleted in the last year, newest first. */
  deletedAccounts?: import("./deleted-accounts").DeletedAccount[];
  /** Which account owns each repository (lower-case owner/name to user id, or gh:<GitHub id> until they sign in). */
  repoOwners?: import("./ownership").RepoOwners;
  /** Repositories clients asked to connect, waiting for the admin. */
  repoRequests?: import("./repo-requests").RepoRequest[];
  /** Each account's own plan and prepaid credit (the server's are `plan` and `billing`). */
  accounts?: import("./ledger").Accounts;
  /** The seller's details for GST invoices, set in Admin. */
  invoiceSettings?: import("./invoices").InvoiceSettings;
  /** Invoices numbered so far in each financial year. */
  invoiceCounters?: import("./invoices").InvoiceCounters;
  /** Who changed what on each client account (invites, roles, credit, plan). */
  accountLog?: import("./account-log").AccountLogEntry[];
  /** Two-step sign-in for the admin (authenticator app), once turned on. */
  adminTwoStep?: import("./two-step").AdminTwoStep;
  /** Raised to end every admin sign-in (see admin.ts). */
  adminSessionVersion?: number;
  /** A two-step secret made in setup, waiting for its first code. */
  adminTwoStepPending?: import("./two-step").AdminTwoStepPending;
  /** Clients' own domains for previews (pr-<n>.<domain>), with their DNS verification. */
  customDomains?: import("./custom-domains").CustomDomain[];
  /** Promo codes the admin made (discounts at checkout, free credit), with who used them. */
  promoCodes?: import("./promo-codes").PromoCode[];
}

export function dataDir() {
  if (process.env.VERCEL) return path.join("/tmp", "orchestrator-data");
  return path.join(process.cwd(), "data");
}

function stateFile() {
  return path.join(dataDir(), "state.json");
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

export function asState(value: unknown): State {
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
  const customDomains = asCustomDomains((value as State).customDomains);
  noteAdminTwoStep(Boolean(adminTwoStep), adminTwoStep ? openSecret(adminTwoStep.secret) : null);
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
    ...(repoRequests ? { repoRequests } : {}),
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

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

/**
 * Writes the whole file, then swaps it in with one rename, so a reader always sees either the old file or the new
 * one. (Deleting the old file first left a moment with no file at all: a request reading then saw empty state, so
 * a signed-in user looked signed out and the previews vanished.) Windows can refuse to rename over an existing
 * file; only then is the old one removed first.
 */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  // Only Mayfly's own user may read it: it holds password hashes, the two-step secret and payment records.
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    await rename(tmp, file);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EEXIST" && code !== "EPERM" && code !== "EACCES") {
      await unlink(tmp).catch(() => {});
      throw error;
    }
  }
  try {
    await unlink(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await rename(tmp, file);
}

export async function loadState(): Promise<State> {
  if (usesMongo()) return loadStateMongo();
  const state = await readJson<State>(stateFile(), { environments: [] });
  return asState(state);
}

export async function saveState(state: State): Promise<void> {
  if (usesMongo()) {
    await saveStateMongo(state);
    return;
  }
  await writeJson(stateFile(), asState(state));
}

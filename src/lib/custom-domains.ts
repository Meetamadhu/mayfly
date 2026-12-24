import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { domainToASCII } from "node:url";
import { repoKey, type RepoOwners } from "./ownership";

/**
 * Custom domains for previews (PREVIEW_CUSTOM_DOMAINS=1).
 *
 * A client sets one domain per repository, such as preview.client.com, and each pull request's preview then opens
 * at pr-<number>.preview.client.com with its own HTTPS certificate. Before Mayfly serves anything there, the client
 * proves the domain is theirs with a DNS TXT record:
 *
 *   _mayfly.preview.client.com  TXT  "mayfly-verify=<token>"
 *
 * The token is random and different for every account that adds the domain, so nobody can verify a domain whose DNS
 * they don't control, and a verified domain can't be added by another account. The web server in front of Mayfly
 * (Caddy on AWS) asks Mayfly before getting a certificate for any name (tlsAllowed below), so certificates are only
 * ever requested for verified domains with a real preview.
 *
 * Who may open a preview doesn't change: a custom domain is a different site from Mayfly, so Mayfly's sign-in cookies
 * never reach it. A visitor without access there is sent to the preview's /p/ link on Mayfly's own address, where the
 * usual checks run (team sign-in, admin, share link, team password). Once they pass, Mayfly sends the visitor back
 * with a one-time entry ticket (valid 60 seconds, for that preview and that host name only). The custom domain turns
 * the ticket into its own cookie for that one preview, so the preview app never sees Mayfly's cookies.
 */

export const TXT_PREFIX = "_mayfly";
export const TXT_VALUE_PREFIX = "mayfly-verify=";
/** Added by the web server in front of Mayfly on custom domains only (the visitor's host name). */
export const CUSTOM_HOST_HEADER = "x-mayfly-custom-host";
/** The one-time entry ticket on the first visit to a custom domain. */
export const ENTRY_PARAM = "mayfly_entry";
/** The custom domain's own cookie for one preview. Never forwarded to the preview app. */
export const DOMAIN_COOKIE = "mayfly_domain";
export const ENTRY_SECONDS = 60;
export const DOMAIN_COOKIE_SECONDS = 8 * 60 * 60;
export const MAX_DOMAINS_PER_ACCOUNT = 20;
/** A domain added but not verified is dropped after this long, so a typo doesn't linger. */
export const PENDING_DAYS = 14;
/** The TXT record is looked up again when a certificate is asked for, at most this often. */
const RECHECK_MS = 10 * 60 * 1000;

export interface CustomDomain {
  /** Lower-case ASCII (punycode) domain, such as preview.client.com. */
  domain: string;
  /** Lower-case owner/name. */
  repository: string;
  /** The client account (team owner's user id) that added it. */
  accountId: string;
  /** Random, per account and domain: the TXT record must hold mayfly-verify=<token>. */
  token: string;
  createdAt: string;
  createdBy: string;
  verifiedAt?: string;
  /** Last time Mayfly looked for the TXT record, and what it found. */
  checkedAt?: string;
  lastProblem?: string;
}

export function customDomainsOn() {
  return /^(1|true|on|yes)$/i.test((process.env.PREVIEW_CUSTOM_DOMAINS ?? "").trim());
}

const RESERVED_ENDINGS = ["localhost", "local", "internal", "arpa", "invalid", "example", "home", "lan", "corp"];

/**
 * A domain a client typed, as lower-case ASCII, or an error. `mayflyHost` is Mayfly's own host name: neither it, a
 * name under it, nor a name above it (such as sslip.io) can be claimed.
 */
export function cleanDomain(value: unknown, mayflyHost = ""): { ok: true; domain: string } | { ok: false; error: string } {
  if (typeof value !== "string") return { ok: false, error: "Enter a domain, such as preview.yourcompany.com." };
  let raw = value.trim().toLowerCase();
  raw = raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (raw.startsWith("*.")) raw = raw.slice(2);
  if (!raw) return { ok: false, error: "Enter a domain, such as preview.yourcompany.com." };
  if (raw.length > 230) return { ok: false, error: "That domain is too long." };
  const ascii = domainToASCII(raw);
  if (!ascii || ascii.length > 200) return { ok: false, error: "That isn't a valid domain." };
  const labels = ascii.split(".");
  if (labels.length < 2) return { ok: false, error: "Use a full domain, such as preview.yourcompany.com." };
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return { ok: false, error: "That isn't a valid domain." };
  }
  const tld = labels[labels.length - 1];
  if (/^\d+$/.test(tld)) return { ok: false, error: "Use a domain name, not an IP address." };
  if (RESERVED_ENDINGS.includes(tld)) return { ok: false, error: "That domain can't be reached on the internet." };
  if (/^pr-\d+$/.test(labels[0])) return { ok: false, error: "Leave out the pr-<number> part: previews get it added." };
  const own = mayflyHost.trim().toLowerCase().replace(/\.$/, "");
  if (own && (ascii === own || ascii.endsWith(`.${own}`) || own.endsWith(`.${ascii}`))) {
    return { ok: false, error: "That's Mayfly's own address. Use a domain your company owns." };
  }
  return { ok: true, domain: ascii };
}

export function newDomainToken() {
  return randomBytes(16).toString("hex");
}

export function txtName(domain: string) {
  return `${TXT_PREFIX}.${domain}`;
}

export function txtValue(token: string) {
  return `${TXT_VALUE_PREFIX}${token}`;
}

/** The preview's address on a custom domain. */
export function previewHost(domain: string, prNumber: number) {
  return `pr-${prNumber}.${domain}`;
}

/** pr-12.preview.client.com → { domain: "preview.client.com", prNumber: 12 }; null for anything else. */
export function parsePreviewHost(value: unknown): { host: string; domain: string; prNumber: number } | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || raw.length > 260) return null;
  const host = raw.trim().toLowerCase().replace(/:\d{1,5}$/, "").replace(/\.$/, "");
  const match = /^pr-(\d{1,9})\.(.+)$/.exec(host);
  if (!match) return null;
  const cleaned = cleanDomain(match[2]);
  if (!cleaned.ok || cleaned.domain !== match[2]) return null;
  const prNumber = Number(match[1]);
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) return null;
  return { host, domain: match[2], prNumber };
}

export function asCustomDomains(value: unknown, now = Date.now()): CustomDomain[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list: CustomDomain[] = [];
  const iso = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const cleaned = cleanDomain(r.domain);
    if (!cleaned.ok || cleaned.domain !== r.domain) continue;
    if (typeof r.repository !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(r.repository)) continue;
    if (typeof r.accountId !== "string" || !r.accountId) continue;
    if (typeof r.token !== "string" || !/^[a-f0-9]{32}$/.test(r.token)) continue;
    if (!iso(r.createdAt) || typeof r.createdBy !== "string") continue;
    const verifiedAt = iso(r.verifiedAt) ? (r.verifiedAt as string) : undefined;
    // An unverified domain is dropped after PENDING_DAYS.
    if (!verifiedAt && now - Date.parse(r.createdAt as string) > PENDING_DAYS * 24 * 60 * 60 * 1000) continue;
    list.push({
      domain: cleaned.domain,
      repository: repoKey(r.repository),
      accountId: r.accountId,
      token: r.token,
      createdAt: r.createdAt as string,
      createdBy: r.createdBy,
      ...(verifiedAt ? { verifiedAt } : {}),
      ...(iso(r.checkedAt) ? { checkedAt: r.checkedAt as string } : {}),
      ...(typeof r.lastProblem === "string" && r.lastProblem ? { lastProblem: r.lastProblem.slice(0, 200) } : {}),
    });
  }
  return list;
}

/**
 * The verified domain for a host name, only while the account that verified it still owns the repository (a
 * repository moved to another client, or a deleted client, stops being served there).
 */
export function liveDomain(domains: CustomDomain[] | undefined, owners: RepoOwners | undefined, domain: string) {
  const found = (domains ?? []).find((item) => item.domain === domain && item.verifiedAt);
  if (!found) return null;
  if (owners?.[found.repository] !== found.accountId) return null;
  return found;
}

/** The verified, live domain for a repository, or null. */
export function domainForRepository(domains: CustomDomain[] | undefined, owners: RepoOwners | undefined, repository: string) {
  const wanted = repoKey(repository);
  const found = (domains ?? []).find((item) => item.repository === wanted && item.verifiedAt);
  if (!found || owners?.[wanted] !== found.accountId) return null;
  return found;
}

// ---------------- DNS ----------------

export type TxtLookup = (name: string) => Promise<string[][]>;
export type AddressLookup = (name: string) => Promise<string[]>;

function resolver() {
  const r = new Resolver({ timeout: 4000, tries: 2 });
  // Public resolvers when configured, so a stale local cache doesn't hide a record the client just added.
  const servers = (process.env.MAYFLY_DNS_SERVERS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (servers.length) r.setServers(servers);
  return r;
}

export const dnsTxt: TxtLookup = (name) => resolver().resolveTxt(name);
export const dnsAddresses: AddressLookup = async (name) => {
  const r = resolver();
  const [v4, v6] = await Promise.all([r.resolve4(name).catch(() => [] as string[]), r.resolve6(name).catch(() => [] as string[])]);
  return [...v4, ...v6];
};

/** Whether the domain's TXT record holds this token. Never throws. */
export async function txtHasToken(domain: string, token: string, lookup: TxtLookup = dnsTxt): Promise<{ ok: boolean; problem?: string }> {
  let records: string[][];
  try {
    records = await lookup(txtName(domain));
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    if (code === "ENOTFOUND" || code === "ENODATA") return { ok: false, problem: `No TXT record found at ${txtName(domain)} yet.` };
    return { ok: false, problem: "DNS didn't answer. Try again in a minute." };
  }
  const wanted = txtValue(token);
  const values = records.map((parts) => parts.join("").trim());
  if (values.includes(wanted)) return { ok: true };
  if (values.some((v) => v.startsWith(TXT_VALUE_PREFIX))) return { ok: false, problem: "The TXT record has a different code. Copy it again from this page." };
  return { ok: false, problem: `No TXT record found at ${txtName(domain)} yet.` };
}

/**
 * Whether preview names under the domain point at Mayfly (same addresses as Mayfly's own host name). Only shown to
 * the client as a hint: certificates and access never depend on it.
 */
export async function pointsHere(domain: string, mayflyHost: string, lookup: AddressLookup = dnsAddresses): Promise<boolean | null> {
  if (!mayflyHost) return null;
  try {
    const [theirs, ours] = await Promise.all([lookup(previewHost(domain, 1)), lookup(mayflyHost)]);
    if (!theirs.length || !ours.length) return theirs.length ? null : false;
    return theirs.some((address) => ours.includes(address));
  } catch {
    return null;
  }
}

/**
 * Whether a certificate may be requested for www.<Mayfly's own host name>, which only redirects to Mayfly. Yes only
 * once its DNS record points at this server too: before that a request would fail, and failed ones are rate limited.
 */
export async function wwwPointsHere(name: unknown, mayflyHost: string, lookup: AddressLookup = dnsAddresses): Promise<boolean> {
  const own = mayflyHost.trim().toLowerCase().replace(/\.$/, "");
  if (typeof name !== "string" || !own || name.trim().toLowerCase().replace(/\.$/, "") !== `www.${own}`) return false;
  try {
    const [www, ours] = await Promise.all([lookup(`www.${own}`), lookup(own)]);
    return www.some((address) => ours.includes(address));
  } catch {
    return false;
  }
}

const recheck = globalThis as unknown as { __mayflyDomainRecheck?: Map<string, { at: number; ok: boolean }> };

/** The TXT record is still there (cached RECHECK_MS), for the certificate check. */
export async function stillVerified(entry: CustomDomain, lookup: TxtLookup = dnsTxt, now = Date.now()) {
  const map = (recheck.__mayflyDomainRecheck ??= new Map());
  const key = `${entry.domain}|${entry.token}`;
  const cached = map.get(key);
  if (cached && now - cached.at < RECHECK_MS) return cached.ok;
  const result = await txtHasToken(entry.domain, entry.token, lookup);
  // A DNS hiccup must not stop an existing domain getting its certificate renewed: only a clear "no" counts.
  const ok = result.ok || result.problem === "DNS didn't answer. Try again in a minute.";
  map.set(key, { at: now, ok });
  if (map.size > 1000) map.delete(map.keys().next().value as string);
  return ok;
}

// ---------------- Entry tickets and the domain's own cookie ----------------

function signingKey(env: Record<string, string | undefined> = process.env) {
  const configured = (env["MAYFLY_SESSION_SECRET"] ?? env["MAYFLY_SECRETS_KEY"] ?? env["MAYFLY_ADMIN_TOKEN"] ?? "").trim();
  if (!configured) return null;
  return createHash("sha256").update(`mayfly-custom-domain:${configured}`).digest();
}

function mac(key: Buffer, payload: string) {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function macMatches(key: Buffer, payload: string, given: string) {
  const a = Buffer.from(mac(key, payload));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

const usedTickets = globalThis as unknown as { __mayflyUsedEntries?: Map<string, number> };

/** A one-time ticket that lets the visitor into one preview on one host name, for ENTRY_SECONDS. */
export function issueEntryTicket(envId: string, host: string, nowMs = Date.now(), env = process.env) {
  const key = signingKey(env);
  if (!key) return null;
  const nonce = randomBytes(12).toString("base64url");
  const exp = Math.floor(nowMs / 1000) + ENTRY_SECONDS;
  const payload = `e1.${exp}.${nonce}`;
  return `${payload}.${mac(key, `${payload}|${envId}|${host}`)}`;
}

/** True once for a valid ticket for this preview and host; a used ticket is refused afterwards. */
export function takeEntryTicket(ticket: unknown, envId: string, host: string, nowMs = Date.now(), env = process.env) {
  const key = signingKey(env);
  if (!key || typeof ticket !== "string" || ticket.length > 200) return false;
  const parts = ticket.split(".");
  if (parts.length !== 4 || parts[0] !== "e1") return false;
  const [, exp, nonce, given] = parts;
  if (!/^\d{1,12}$/.test(exp) || !/^[\w-]{16}$/.test(nonce)) return false;
  if (!macMatches(key, `e1.${exp}.${nonce}|${envId}|${host}`, given)) return false;
  if (Number(exp) * 1000 <= nowMs) return false;
  const used = (usedTickets.__mayflyUsedEntries ??= new Map());
  for (const [seen, until] of used) if (until * 1000 <= nowMs) used.delete(seen);
  if (used.has(nonce)) return false;
  used.set(nonce, Number(exp));
  return true;
}

/** The cookie value that keeps the visitor in one preview on one host name. */
export function issueDomainPass(envId: string, host: string, nowMs = Date.now(), env = process.env) {
  const key = signingKey(env);
  if (!key) return null;
  const exp = Math.floor(nowMs / 1000) + DOMAIN_COOKIE_SECONDS;
  return `d1.${exp}.${mac(key, `d1.${exp}|${envId}|${host}`)}`;
}

export function domainPassMatches(value: string | undefined, envId: string, host: string, nowMs = Date.now(), env = process.env) {
  const key = signingKey(env);
  if (!key || !value || value.length > 120) return false;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "d1" || !/^\d{1,12}$/.test(parts[1])) return false;
  if (!macMatches(key, `d1.${parts[1]}|${envId}|${host}`, parts[2])) return false;
  return Number(parts[1]) * 1000 > nowMs;
}

/** Every mayfly_domain value in a Cookie header (a page could add a second one under a parent domain). */
export function domainPassesFrom(header: string | string[] | undefined): string[] {
  const joined = Array.isArray(header) ? header.join("; ") : (header ?? "");
  const found: string[] = [];
  for (const part of joined.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === DOMAIN_COOKIE) found.push(part.slice(eq + 1).trim());
  }
  return found;
}

export function domainCookie(value: string, secure: boolean) {
  // Host-only (no Domain), so other names under the client's domain never get it. Lax lets the first visit after
  // the redirect from Mayfly carry it.
  return `${DOMAIN_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DOMAIN_COOKIE_SECONDS}${secure ? "; Secure" : ""}`;
}

/** The address without the entry ticket. */
export function withoutEntry(originalUrl: string): { ticket: string | null; rest: string } {
  const q = originalUrl.indexOf("?");
  if (q === -1) return { ticket: null, rest: originalUrl };
  const params = new URLSearchParams(originalUrl.slice(q + 1));
  const ticket = params.get(ENTRY_PARAM);
  if (ticket === null) return { ticket: null, rest: originalUrl };
  params.delete(ENTRY_PARAM);
  const rest = params.toString();
  return { ticket, rest: `${originalUrl.slice(0, q)}${rest ? `?${rest}` : ""}` };
}

/** What the client sees about one domain (the token is theirs to copy into DNS). */
export function domainView(entry: CustomDomain) {
  return {
    domain: entry.domain,
    repository: entry.repository,
    verified: Boolean(entry.verifiedAt),
    verifiedAt: entry.verifiedAt ?? null,
    checkedAt: entry.checkedAt ?? null,
    problem: entry.lastProblem ?? null,
    txtName: txtName(entry.domain),
    txtValue: txtValue(entry.token),
    wildcard: `*.${entry.domain}`,
    example: previewHost(entry.domain, 12),
  };
}

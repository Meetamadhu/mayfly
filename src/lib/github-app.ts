import { createPrivateKey, createSign, type KeyObject } from "node:crypto";

/**
 * Mayfly as a GitHub App (GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY_BASE64, or GITHUB_APP_PRIVATE_KEY).
 *
 * Instead of one long-lived personal token and a webhook added by hand to every repository, a team installs the app
 * on the repositories it wants previews for. Mayfly then:
 *   - signs a short JSON Web Token with the app's private key (valid 9 minutes) to talk to GitHub as the app,
 *   - asks for an access key for one repository at a time; GitHub makes it expire after an hour, and it can only
 *     touch that repository with the permissions the app was given,
 *   - treats every repository the app is installed on as allowed (PREVIEW_REPOS still works alongside it).
 *
 * The private key never leaves Mayfly's process: it isn't passed to git, Docker or previews (see builder.ts
 * childEnv and deployer.ts), and only the signed token or the hour-long access key is ever sent to GitHub.
 * A personal token (GITHUB_TOKEN) keeps working for anything the app isn't installed on.
 */

type AppSettings = { appId: string; key: KeyObject };

let settingsCache: { raw: string; settings: AppSettings | null } | null = null;

function readKey(): string {
  const base64 = (process.env.GITHUB_APP_PRIVATE_KEY_BASE64 ?? "").trim();
  if (base64) {
    try {
      return Buffer.from(base64, "base64").toString("utf8");
    } catch {
      return "";
    }
  }
  // A PEM pasted on one line with \n written out, as many hosts store multi-line values.
  return (process.env.GITHUB_APP_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
}

/** The app's ID and private key, or null when the app isn't set up (or the key can't be read). */
export function githubAppSettings(): AppSettings | null {
  const appId = (process.env.GITHUB_APP_ID ?? "").trim();
  const pem = readKey();
  const raw = `${appId}\n${pem}`;
  if (settingsCache?.raw === raw) return settingsCache.settings;
  let settings: AppSettings | null = null;
  if (/^\d{1,12}$/.test(appId) && pem.includes("PRIVATE KEY")) {
    try {
      settings = { appId, key: createPrivateKey(pem) };
    } catch {
      console.warn("[mayfly] GITHUB_APP_PRIVATE_KEY can't be read as a private key. The GitHub App is not used.");
    }
  } else if (appId || pem) {
    console.warn("[mayfly] GitHub App: set both GITHUB_APP_ID (a number) and GITHUB_APP_PRIVATE_KEY_BASE64. The app is not used.");
  }
  settingsCache = { raw, settings };
  return settings;
}

export function githubAppConfigured() {
  return githubAppSettings() !== null;
}

function apiBase() {
  return (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, "");
}

const HEADERS = {
  Accept: "application/vnd.github+json",
  "Content-Type": "application/json",
  "User-Agent": "mayfly",
  "X-GitHub-Api-Version": "2022-11-28",
} as const;

function base64url(input: Buffer | string) {
  return Buffer.from(input).toString("base64url");
}

/** A token that proves "this is the app" for 9 minutes (GitHub allows at most 10). Backdated a minute for clock drift. */
export function appJwt(now = Date.now(), settings = githubAppSettings()): string {
  if (!settings) throw new Error("The GitHub App isn't set up.");
  const seconds = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: seconds - 60, exp: seconds + 9 * 60, iss: settings.appId }));
  const signature = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(settings.key);
  return `${header}.${payload}.${base64url(signature)}`;
}

async function asApp(path: string, init: { method?: string; body?: unknown } = {}) {
  return fetch(`${apiBase()}${path}`, {
    method: init.method ?? "GET",
    headers: { ...HEADERS, Authorization: `Bearer ${appJwt()}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(8000),
  });
}

const INSTALLATION_TTL_MS = 10 * 60 * 1000;
const NOT_INSTALLED_TTL_MS = 60 * 1000;
/** Ask for a new access key when the current one has less than this left. */
const TOKEN_MARGIN_MS = 5 * 60 * 1000;

const installations = new Map<string, { id: number | null; at: number }>();
const tokens = new Map<string, { token: string; expiresAt: number }>();
/** Access keys Mayfly got from the app (key → expiry), so their comments are recognised as Mayfly's own. */
const appTokens = new Map<string, number>();
let slug: string | null = null;
let installed = new Set<string>();
let installedAt = 0;

/** Test helper: forget everything cached about the app. */
export function resetGithubAppCache() {
  installations.clear();
  tokens.clear();
  appTokens.clear();
  slug = null;
  installed = new Set();
  installedAt = 0;
  settingsCache = null;
}

function validRepository(repository: string) {
  const value = repository.trim().toLowerCase();
  return /^[\w.-]+\/[\w.-]+$/.test(value) ? value : null;
}

async function installationFor(repository: string, now = Date.now()): Promise<number | null> {
  const cached = installations.get(repository);
  if (cached && now - cached.at < (cached.id === null ? NOT_INSTALLED_TTL_MS : INSTALLATION_TTL_MS)) return cached.id;
  const response = await asApp(`/repos/${repository}/installation`);
  if (response.status === 404) {
    installations.set(repository, { id: null, at: now });
    return null;
  }
  if (!response.ok) throw new Error(`GitHub App: couldn't look up ${repository} (${response.status}).`);
  const body = (await response.json()) as { id?: unknown };
  const id = typeof body.id === "number" && Number.isInteger(body.id) ? body.id : null;
  installations.set(repository, { id, at: now });
  return id;
}

async function accessKey(installationId: number, repositoryName?: string) {
  const response = await asApp(`/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    body: repositoryName ? { repositories: [repositoryName] } : {},
  });
  if (!response.ok) throw new Error(`GitHub App: couldn't get an access key (${response.status}).`);
  const body = (await response.json()) as { token?: unknown; expires_at?: unknown };
  const token = typeof body.token === "string" ? body.token : "";
  const expiresAt = typeof body.expires_at === "string" ? Date.parse(body.expires_at) : NaN;
  if (!token) throw new Error("GitHub App: GitHub sent no access key.");
  const until = Number.isNaN(expiresAt) ? Date.now() + 55 * 60 * 1000 : expiresAt;
  for (const [key, at] of appTokens) if (at < Date.now()) appTokens.delete(key);
  appTokens.set(token, until);
  return { token, expiresAt: until };
}

/**
 * An access key for one repository, from the app, or null when the app isn't set up or isn't installed there.
 * Kept until five minutes before GitHub expires it.
 */
export async function appTokenFor(repository: string, now = Date.now()): Promise<string | null> {
  if (!githubAppConfigured()) return null;
  const repo = validRepository(repository);
  if (!repo) return null;
  const cached = tokens.get(repo);
  if (cached && cached.expiresAt - now > TOKEN_MARGIN_MS) return cached.token;
  const id = await installationFor(repo, now);
  if (id === null) return null;
  const fresh = await accessKey(id, repo.split("/")[1]);
  tokens.set(repo, fresh);
  return fresh.token;
}

function personalToken() {
  return (process.env.GITHUB_TOKEN ?? process.env.MAYFLY_GITHUB_TOKEN ?? "").trim();
}

/**
 * The key to use for a repository: the app's when it's installed there, otherwise the personal token, otherwise "".
 * A failure to reach GitHub as the app falls back to the personal token rather than failing the caller.
 */
export async function githubTokenFor(repository: string): Promise<string> {
  try {
    const token = await appTokenFor(repository);
    if (token) return token;
  } catch (error) {
    console.warn(`[mayfly] ${error instanceof Error ? error.message : "GitHub App: request failed."}`);
  }
  return personalToken();
}

/** The account name GitHub shows on comments written with this key, when it is one of the app's: <slug>[bot]. */
export async function appLoginFor(token: string): Promise<string | null> {
  if (!appTokens.has(token)) return null;
  if (!slug) {
    const response = await asApp("/app");
    if (!response.ok) return null;
    const body = (await response.json()) as { slug?: unknown };
    slug = typeof body.slug === "string" && /^[\w.-]{1,100}$/.test(body.slug) ? body.slug : null;
  }
  return slug ? `${slug}[bot]` : null;
}

/** Repositories the app is installed on (lower case), as last read from GitHub. */
export function installedRepositories(): string[] {
  return [...installed].sort();
}

/**
 * Reads every repository the app is installed on. Called at start, every few minutes, and when GitHub says the
 * installation changed. If GitHub can't be reached, the last list is kept.
 */
export async function refreshInstalledRepositories(now = Date.now()): Promise<string[]> {
  if (!githubAppConfigured()) {
    installed = new Set();
    return [];
  }
  try {
    const found = new Set<string>();
    const list = await asApp("/app/installations?per_page=100");
    if (!list.ok) throw new Error(`GitHub App: couldn't list installations (${list.status}).`);
    const items = (await list.json()) as { id?: unknown }[];
    for (const item of Array.isArray(items) ? items.slice(0, 100) : []) {
      if (typeof item.id !== "number" || !Number.isInteger(item.id)) continue;
      const { token } = await accessKey(item.id);
      for (let page = 1; page <= 10; page += 1) {
        const response = await fetch(`${apiBase()}/installation/repositories?per_page=100&page=${page}`, {
          headers: { ...HEADERS, Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`GitHub App: couldn't list repositories (${response.status}).`);
        const body = (await response.json()) as { repositories?: { full_name?: unknown }[] };
        const repos = Array.isArray(body.repositories) ? body.repositories : [];
        for (const repo of repos) {
          const name = typeof repo.full_name === "string" ? validRepository(repo.full_name) : null;
          if (!name) continue;
          found.add(name);
          installations.set(name, { id: item.id, at: now });
        }
        if (repos.length < 100) break;
      }
    }
    installed = found;
    installedAt = now;
  } catch (error) {
    console.warn(`[mayfly] ${error instanceof Error ? error.message : "GitHub App: couldn't read installations."} Keeping the last list.`);
  }
  return installedRepositories();
}

/** When the installed list was last read successfully (0 = never). */
export function installedRepositoriesReadAt() {
  return installedAt;
}

const REFRESH_EVERY_MS = 5 * 60 * 1000;
let refreshTimer: NodeJS.Timeout | null = null;

/** Reads the installed repositories now and every five minutes. Does nothing when the app isn't set up. */
export function startInstalledRepositoriesRefresh() {
  if (!githubAppConfigured() || refreshTimer) return;
  void refreshInstalledRepositories();
  refreshTimer = setInterval(() => void refreshInstalledRepositories(), REFRESH_EVERY_MS);
  refreshTimer.unref();
}

/** GitHub says the app was installed, removed, or given different repositories: read the list again soon. */
export function installationChanged(eventName: string | null) {
  if (!githubAppConfigured()) return false;
  if (eventName !== "installation" && eventName !== "installation_repositories") return false;
  installations.clear();
  tokens.clear();
  void refreshInstalledRepositories();
  return true;
}

/**
 * Where a repository's app lives and how its preview starts, for repositories that aren't one website at the top:
 * a backend in backend/, an API next to a frontend, or an app that needs a step (database migrations) before it runs.
 *
 * - folder: build only this folder of the repository. Its own Dockerfile is used, or Mayfly writes one.
 * - beforeStart: a command run once per deploy, inside the preview's image with the preview's variables (and its
 *   sandbox database), before the app starts. For example `npx prisma migrate deploy`.
 * - openPath: the page a preview opens on, for example /api-docs for an API whose home page is a 404.
 * - apiFolder: a backend that runs beside the website, for repositories that keep both (frontend/ and backend/).
 *   Each pull request then gets both, built from the same commit, and the website talks to that commit's backend.
 * - apiPath: requests under this path (default /api) go to the backend instead of the website, on the same address.
 *
 * No imports, so the settings page and the server share these checks.
 */

export interface AppSource {
  folder?: string;
  beforeStart?: string;
  openPath?: string;
  apiFolder?: string;
  apiPath?: string;
}

/** Where requests go to the backend when apiPath isn't set. */
export const DEFAULT_API_PATH = "/api";

export const MAX_BEFORE_START_CHARS = 500;
const SEGMENT = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
/** One to four folder names, each starting with a letter or digit, so ".." and hidden folders are never allowed. */
const FOLDER_PATTERN = new RegExp(`^${SEGMENT}(?:/${SEGMENT}){0,3}$`);
/** A path on the preview itself: starts with one "/", no "?", "#", spaces or "\". */
const OPEN_PATH_PATTERN = /^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/-]{0,199}$/;
/** One to four plain path parts, such as /api or /api/v1. Each starts with a letter or digit, so /_next and /__preview_* can't be taken. */
const API_PATH_PATTERN = /^(?:\/[A-Za-z0-9][A-Za-z0-9._~-]{0,63}){1,4}$/;

export type AppSourceParse = { ok: true; value: AppSource } | { ok: false; error: string };

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** "backend", "/backend/", "./apps/api" → the folder as Mayfly stores it, or "" for the top of the repository. */
export function cleanFolder(raw: string) {
  return raw
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/^\/+|\/+$/g, "");
}

/** Check the three settings as sent by the settings page. Missing or empty means "not set". */
export function parseAppSource(raw: {
  folder?: unknown;
  beforeStart?: unknown;
  openPath?: unknown;
  apiFolder?: unknown;
  apiPath?: unknown;
}): AppSourceParse {
  const value: AppSource = {};
  const folder = cleanFolder(text(raw.folder));
  if (folder) {
    if (!FOLDER_PATTERN.test(folder)) {
      return { ok: false, error: "Enter a folder in the repository, such as backend or apps/api (letters, digits, . _ and -)." };
    }
    value.folder = folder;
  }
  const beforeStart = text(raw.beforeStart);
  if (beforeStart) {
    if (beforeStart.length > MAX_BEFORE_START_CHARS) return { ok: false, error: `Keep the command before start under ${MAX_BEFORE_START_CHARS} characters.` };
    if (/[\u0000\r\n]/.test(beforeStart)) return { ok: false, error: "Put the command before start on one line (join steps with &&)." };
    value.beforeStart = beforeStart;
  }
  const openPath = text(raw.openPath);
  if (openPath && openPath !== "/") {
    if (!OPEN_PATH_PATTERN.test(openPath)) {
      return { ok: false, error: "The page to open should be a path on the preview, such as /api-docs (no ?, # or spaces)." };
    }
    value.openPath = openPath;
  }
  const apiFolder = cleanFolder(text(raw.apiFolder));
  if (apiFolder) {
    if (!FOLDER_PATTERN.test(apiFolder)) {
      return { ok: false, error: "Enter the backend's folder in the repository, such as backend or apps/api (letters, digits, . _ and -)." };
    }
    if (apiFolder.toLowerCase() === (value.folder ?? "").toLowerCase()) {
      return { ok: false, error: "The backend folder is the same as the website's folder. Use two different folders, such as frontend and backend." };
    }
    value.apiFolder = apiFolder;
  }
  const rawApiPath = text(raw.apiPath);
  if (/^\/+$/.test(rawApiPath)) {
    return { ok: false, error: "The backend path can't be / (the website is there). Use a path such as /api." };
  }
  const apiPath = rawApiPath.replace(/\/+$/, "");
  if (apiPath && apiPath !== DEFAULT_API_PATH) {
    if (!API_PATH_PATTERN.test(apiPath)) {
      return { ok: false, error: "The backend path should be a path such as /api or /api/v1 (letters, digits, . _ ~ and -)." };
    }
    value.apiPath = apiPath;
  }
  return { ok: true, value };
}

/** Whether a request path (with or without its query) goes to the backend under apiPath. */
export function isApiRequest(url: string, apiPath: string) {
  const pathOnly = url.split("?")[0].split("#")[0];
  return pathOnly === apiPath || pathOnly.startsWith(`${apiPath}/`);
}

/** A saved entry, kept only if it still passes the checks (a damaged entry is dropped, not used). */
export function asStoredAppSource(raw: Record<string, unknown>): AppSource {
  // Each setting on its own, so one damaged entry doesn't drop the others.
  const out: AppSource = {};
  for (const key of ["folder", "beforeStart", "openPath", "apiPath"] as const) {
    const parsed = parseAppSource({ [key]: raw[key] });
    if (parsed.ok) Object.assign(out, parsed.value);
  }
  // Checked against the website's folder, so the two are never the same.
  const api = parseAppSource({ folder: out.folder, apiFolder: raw.apiFolder });
  if (api.ok && api.value.apiFolder) out.apiFolder = api.value.apiFolder;
  return out;
}

/** The preview's address with the page it should open on. */
export function withOpenPath(url: string, openPath: string | undefined | null) {
  if (!openPath) return url;
  return `${url.replace(/\/+$/, "")}${openPath}`;
}

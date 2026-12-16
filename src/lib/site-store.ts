import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { asSite, MAX_LOG, MEDIA_FILE, publicSite, type PublicSite, type SiteContent } from "./site-content";
import { createExclusive, dataDir, readJson, writeJson } from "./store";
import { mayflyDatabase, usesMongo } from "./store-mongo";

/**
 * Where the website's content is kept: data/site.json, or with MongoDB a "site" document beside Mayfly's state.
 * Pictures and CVs are files in data/site-media and data/site-private (outside the web root; served only by the
 * routes in server/routes/site.ts). One Mayfly uses a database at a time, so changes are queued in this process and
 * the content is kept in memory between them.
 */

const exclusiveSite = createExclusive("__mayflySiteLock");
const memory = globalThis as unknown as { __mayflySite?: SiteContent };

function siteFile() {
  return path.join(dataDir(), "site.json");
}
export function mediaDir() {
  return path.join(dataDir(), "site-media");
}
export function privateDir() {
  return path.join(dataDir(), "site-private");
}

type SiteDoc = { _id: string; data: unknown; updatedAt: Date };

async function readStored(): Promise<SiteContent> {
  if (usesMongo()) {
    const doc = await (await mayflyDatabase()).collection<SiteDoc>("site").findOne({ _id: "content" });
    return asSite(doc?.data);
  }
  return asSite(await readJson<unknown>(siteFile(), null));
}

async function writeStored(site: SiteContent) {
  if (usesMongo()) {
    await (await mayflyDatabase())
      .collection<SiteDoc>("site")
      .replaceOne({ _id: "content" }, { data: site, updatedAt: new Date() }, { upsert: true });
    return;
  }
  await writeJson(siteFile(), site);
}

export async function loadSite(): Promise<SiteContent> {
  if (memory.__mayflySite) return memory.__mayflySite;
  const site = await readStored();
  memory.__mayflySite = site;
  return site;
}

/** What the public pages show (also handed to the Next.js pages, see site-bridge.ts). */
export async function loadPublicSite(): Promise<PublicSite> {
  return publicSite(await loadSite());
}

/**
 * Change the content: `change` gets a copy to edit and returns what to tell the caller. The result is checked again
 * (asSite) before it is saved, and the change is added to the log with who made it.
 */
export function changeSite<T>(who: string, what: string, change: (site: SiteContent) => T | Promise<T>): Promise<T> {
  return exclusiveSite(async () => {
    const current = await loadSite();
    const draft = structuredClone(current);
    const result = await change(draft);
    if (result && typeof result === "object" && "ok" in result && (result as { ok: unknown }).ok === false) return result;
    if (what) draft.log = [{ at: new Date().toISOString(), who, what: what.slice(0, 300) }, ...draft.log].slice(0, MAX_LOG);
    const next = asSite(draft);
    await writeStored(next);
    memory.__mayflySite = next;
    return result;
  });
}

/** Put back the content from a backup (deploy/aws/backup.sh restore, while Mayfly is stopped). */
export async function replaceSite(raw: unknown) {
  const site = asSite(raw);
  await exclusiveSite(async () => {
    await writeStored(site);
    memory.__mayflySite = site;
  });
}

/** Forget the copy in memory (tests, and after a restore). */
export function forgetSite() {
  delete memory.__mayflySite;
}

// ---------- Files ----------

export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_RESUME_BYTES = 3 * 1024 * 1024;

/**
 * What an uploaded picture really is, from its first bytes (never from its name or the type the browser claims).
 * Only PNG, JPEG, GIF and WebP: SVG is refused because it can carry scripts.
 */
export function imageKind(bytes: Buffer): { ext: "png" | "jpg" | "gif" | "webp"; type: string } | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", type: "image/png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  const head = bytes.subarray(0, 6).toString("latin1");
  if (head === "GIF87a" || head === "GIF89a") return { ext: "gif", type: "image/gif" };
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

export function isPdf(bytes: Buffer) {
  return bytes.length > 8 && bytes.subarray(0, 5).toString("latin1") === "%PDF-";
}

export const MEDIA_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Saves a checked picture under a new random name and returns that name. */
export async function saveImage(bytes: Buffer, ext: string) {
  const file = `${randomBytes(12).toString("hex")}.${ext}`;
  if (!MEDIA_FILE.test(file)) throw new Error("bad media name");
  await mkdir(mediaDir(), { recursive: true, mode: 0o700 });
  await writeFile(path.join(mediaDir(), file), bytes, { mode: 0o600 });
  return file;
}

export async function readImage(file: string) {
  if (!MEDIA_FILE.test(file)) return null;
  try {
    return await readFile(path.join(mediaDir(), file));
  } catch {
    return null;
  }
}

export async function deleteImage(file: string) {
  if (!MEDIA_FILE.test(file)) return;
  await unlink(path.join(mediaDir(), file)).catch(() => {});
}

const RESUME = /^[a-f0-9-]{36}\.pdf$/;

export async function saveResume(bytes: Buffer) {
  const file = `${randomUUID()}.pdf`;
  const dir = path.join(privateDir(), "resumes");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path.join(dir, file), bytes, { mode: 0o600 });
  return file;
}

export async function readResume(file: string) {
  if (!RESUME.test(file)) return null;
  try {
    return await readFile(path.join(privateDir(), "resumes", file));
  } catch {
    return null;
  }
}

export async function deleteResume(file: string) {
  if (!RESUME.test(file)) return;
  await unlink(path.join(privateDir(), "resumes", file)).catch(() => {});
}

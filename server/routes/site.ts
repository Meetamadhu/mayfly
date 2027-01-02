import { randomUUID } from "node:crypto";
import express, { Router, type Request, type RequestHandler, type Response } from "express";
import { cleanEmail, cookieFrom, isPaused, USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { applicantEmail } from "@/lib/applicant-email";
import { interviewEmail } from "@/lib/interview-email";
import { rejectionEmail } from "@/lib/rejection-email";
import { applicationEmail, applicationRecipients, createLimiter, isMailAddress } from "@/lib/contact";
import { mailSettings, sendMail, type Mail } from "@/lib/mailer";
import {
  canEditCollection,
  canEditLegal,
  canEditPage,
  canSeeApplications,
  canUseMedia,
  checkFields,
  cleanText,
  collectionSpec,
  COLLECTIONS,
  LEGAL_FIELDS,
  LEGAL_KEYS,
  LEGAL_LABELS,
  MAX_APPLICATIONS,
  MAX_MEDIA,
  PAGE_KEYS,
  PAGE_LABELS,
  pageFields,
  APPLICATION_STATUSES,
  INTERVIEW_OUTCOMES,
  MAX_FEEDBACK_NOTES,
  MAX_FEEDBACK_TEXT,
  MAX_INTERVIEWS,
  MAX_REJECTION_REASON,
  ROLE_LABELS,
  safeHref,
  SITE_ROLES,
  slugify,
  type Editor,
  type Interview,
  type Item,
  type JobApplication,
  type LegalKey,
  type PageKey,
  type SiteContent,
  type SiteRole,
} from "@/lib/site-content";
import {
  changeSite,
  deleteImage,
  deleteResume,
  imageKind,
  isPdf,
  loadSite,
  MAX_IMAGE_BYTES,
  MAX_RESUME_BYTES,
  MEDIA_TYPES,
  readImage,
  readResume,
  saveImage,
  saveResume,
} from "@/lib/site-store";
import { loadState } from "@/lib/store";
import { isAdminRequest } from "../lib/account";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * The website's content manager (Admin → Website) and the public bits that go with it.
 *
 * Public:
 *   GET  /site-media/:file                              an uploaded picture
 *   POST /api/site/admin/applications/:id/confirmation  send the applicant's confirmation email again
 *   POST /api/site/apply                                a job application (JSON, rate limited, PDF CV or a link), also
 *                                                       emailed to APPLICATION_EMAIL_TO when mail is set up
 * Editors (the Mayfly admin, or a signed-in account the admin gave a website role):
 *   GET    /api/site/admin                              everything the editor may see
 *   PUT    /api/site/admin/pages/:page                  a page's heading, intro, banner and extra fields
 *   PUT    /api/site/admin/legal/:page                  Privacy Policy or Terms of Service
 *   POST   /api/site/admin/items/:list                  add a service, post, job, client, testimonial, FAQ…
 *   PUT    /api/site/admin/items/:list/:id              change one
 *   DELETE /api/site/admin/items/:list/:id              remove one
 *   POST   /api/site/admin/items/:list/order            { ids } in the order to show them
 *   POST   /api/site/admin/media                        upload a picture (the file itself as the body)
 *   PATCH  /api/site/admin/media/:file                  { alt }
 *   DELETE /api/site/admin/media/:file                  remove a picture nothing uses
 *   PATCH  /api/site/admin/applications/:id             { status, email?, reason? }; email and reason only with "rejected",
 *                                                       to tell the applicant
 *   DELETE /api/site/admin/applications/:id
 *   POST   /api/site/admin/applications/:id/feedback       { text } a note for the team, never shown to the applicant
 *   DELETE /api/site/admin/applications/:id/feedback/:nid
 *   POST   /api/site/admin/applications/:id/interviews       { round, at, with?, where?, email? } arrange an interview
 *   PATCH  /api/site/admin/applications/:id/interviews/:iid  { outcome } how it went (null: not said yet)
 *   DELETE /api/site/admin/applications/:id/interviews/:iid  { email? } take it off, and tell the applicant if asked
 *   GET    /api/site/admin/applications/:id/cv          download the CV
 * The admin only:
 *   PUT    /api/site/admin/staff                        { email, role } give an account a website role
 *   DELETE /api/site/admin/staff/:userId
 *
 * Every change is checked field by field (site-content.ts) and logged with who made it. Changes from a signed-in
 * account must come from this site (Origin matches Host), like the admin's.
 */
export const siteRouter = Router();

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

function jsonBody(limit: string): RequestHandler {
  const parse = express.json({ limit });
  return (req, res, next) => {
    if (!req.is("application/json")) {
      sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 415);
      return;
    }
    parse(req, res, (err?: unknown) => {
      if (err) {
        const tooBig = (err as { type?: string }).type === "entity.too.large";
        sendJson(res, { ok: false, code: tooBig ? "too_large" : "invalid", error: tooBig ? "That's too much to send at once." : "Send the form as JSON." }, tooBig ? 413 : 400);
        return;
      }
      next();
    });
  };
}

const content = jsonBody("256kb");

/** Who is editing: the admin, or a signed-in account with a website role. Answers 401/403 itself otherwise. */
async function editorFor(req: Request, res: Response): Promise<Editor | null> {
  if (isAdminRequest(req)) return { admin: true, label: "Admin" };
  const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
  if (!userId) {
    sendJson(res, { ok: false, code: "unauthorized", error: "Sign in to edit the website." }, 401);
    return null;
  }
  const [state, site] = await Promise.all([loadState(), loadSite()]);
  const user = state.users?.find((item) => item.id === userId);
  const staff = site.staff.find((item) => item.userId === userId);
  if (!user || !staff || isPaused(state.users, userId)) {
    sendJson(res, { ok: false, code: "forbidden", error: "Your account can't edit the website. Ask the Mayfly admin for access." }, 403);
    return null;
  }
  if (req.method !== "GET" && req.method !== "HEAD" && !originMatchesHost(header(req))) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return null;
  }
  return { admin: false, role: staff.role, label: user.email ?? user.name, userId };
}

function denied(res: Response) {
  sendJson(res, { ok: false, code: "forbidden", error: "Your website role can't change this." }, 403);
}

function param(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Every picture in use, and where, so one in use isn't deleted from under a page. */
function mediaUses(site: SiteContent): Map<string, string[]> {
  const uses = new Map<string, string[]>();
  const note = (text: unknown, where: string) => {
    if (typeof text !== "string") return;
    for (const match of text.matchAll(/[a-f0-9]{24}\.(?:png|jpg|gif|webp)/g)) uses.set(match[0], [...(uses.get(match[0]) ?? []), where]);
  };
  for (const key of PAGE_KEYS) for (const value of Object.values(site.pages[key])) note(value, `${PAGE_LABELS[key]} page`);
  for (const key of LEGAL_KEYS) note(site.legal[key].body, LEGAL_LABELS[key]);
  for (const spec of COLLECTIONS) {
    for (const item of site[spec.key]) {
      for (const value of Object.values(item)) note(value, `${spec.title}: ${String(item[spec.nameField] ?? "")}`);
    }
  }
  return uses;
}

/** What one editor may see: applications only for those who handle them, staff only for the admin. */
async function editorView(editor: Editor) {
  const site = await loadSite();
  const uses = mediaUses(site);
  let staff: { userId: string; role: SiteRole; name: string; email: string | null; addedAt: string }[] | undefined;
  if (editor.admin) {
    const users = (await loadState()).users ?? [];
    staff = site.staff.map((member) => {
      const user = users.find((item) => item.id === member.userId);
      return { ...member, name: user?.name ?? "Removed account", email: user?.email ?? null };
    });
  }
  return {
    ok: true,
    editor: { admin: editor.admin, role: editor.role ?? null, label: editor.label },
    site: {
      pages: site.pages,
      legal: site.legal,
      ...Object.fromEntries(COLLECTIONS.map((spec) => [spec.key, site[spec.key]])),
      media: canUseMedia(editor) ? site.media.map((item) => ({ ...item, usedIn: uses.get(item.file) ?? [] })) : [],
      applications: canSeeApplications(editor) ? site.applications : [],
      log: editor.admin || editor.role === "editor" ? site.log.slice(0, 100) : [],
    },
    ...(staff ? { staff } : {}),
  };
}

siteRouter.get(
  "/api/site/admin",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.put(
  "/api/site/admin/pages/:page",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    const key = param(req.params.page) as PageKey;
    if (!PAGE_KEYS.includes(key)) {
      sendJson(res, { ok: false, code: "not_found", error: "There's no such page." }, 404);
      return;
    }
    if (!canEditPage(editor, key)) return denied(res);
    const site = await loadSite();
    const checked = checkFields(pageFields(key), req.body, new Set(site.media.map((m) => m.file)));
    if (!checked.ok) {
      sendJson(res, { ok: false, code: "invalid", field: checked.field, error: checked.error }, 400);
      return;
    }
    await changeSite(editor.label, `Changed the ${PAGE_LABELS[key]} page`, (draft) => {
      draft.pages[key] = { ...checked.value, updatedAt: new Date().toISOString() };
    });
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.put(
  "/api/site/admin/legal/:page",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    const key = param(req.params.page) as LegalKey;
    if (!LEGAL_KEYS.includes(key)) {
      sendJson(res, { ok: false, code: "not_found", error: "There's no such page." }, 404);
      return;
    }
    if (!canEditLegal(editor)) return denied(res);
    const checked = checkFields(LEGAL_FIELDS, req.body);
    if (!checked.ok) {
      sendJson(res, { ok: false, code: "invalid", field: checked.field, error: checked.error }, 400);
      return;
    }
    if (checked.value.published === true && checked.value.reviewed !== true) {
      sendJson(res, { ok: false, code: "invalid", field: "reviewed", error: "Have a lawyer review the text, and tick that box, before showing it on the website." }, 400);
      return;
    }
    if (checked.value.published === true && /\[[^\]\n]{2,120}\]/.test(String(checked.value.body).replace(/\[[^\]]*\]\([^)]*\)/g, ""))) {
      sendJson(res, { ok: false, code: "invalid", field: "body", error: "Fill in or remove everything in [square brackets] before showing it on the website." }, 400);
      return;
    }
    await changeSite(editor.label, `${checked.value.published ? "Saved and showed" : "Saved"} the ${LEGAL_LABELS[key]}`, (draft) => {
      draft.legal[key] = { ...checked.value, updatedAt: new Date().toISOString() };
    });
    sendJson(res, await editorView(editor));
  }),
);

function collectionOf(req: Request, res: Response, editor: Editor) {
  const spec = collectionSpec(param(req.params.list));
  if (!spec) {
    sendJson(res, { ok: false, code: "not_found", error: "There's no such list." }, 404);
    return null;
  }
  if (!canEditCollection(editor, spec.key)) {
    denied(res);
    return null;
  }
  return spec;
}

siteRouter.post(
  "/api/site/admin/items/:list/order",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    const spec = collectionOf(req, res, editor);
    if (!spec) return;
    const ids = (req.body as { ids?: unknown })?.ids;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
      sendJson(res, { ok: false, code: "invalid", error: "Send { ids: [...] }." }, 400);
      return;
    }
    await changeSite(editor.label, `Reordered ${spec.title.toLowerCase()}`, (draft) => {
      const items = draft[spec.key];
      const rank = new Map((ids as string[]).map((id, index) => [id, index]));
      draft[spec.key] = [...items].sort((a, b) => (rank.get(a.id) ?? 1e6) - (rank.get(b.id) ?? 1e6));
    });
    sendJson(res, await editorView(editor));
  }),
);

/** A slug no other item in the list has. */
function freeSlug(items: Item[], wanted: string, id: string) {
  const base = slugify(wanted);
  let slug = base;
  for (let n = 2; items.some((item) => item.id !== id && item.slug === slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

siteRouter.post(
  "/api/site/admin/items/:list",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    const spec = collectionOf(req, res, editor);
    if (!spec) return;
    const site = await loadSite();
    if (site[spec.key].length >= spec.max) {
      sendJson(res, { ok: false, code: "full", error: `There can be at most ${spec.max} in this list. Remove one first.` }, 409);
      return;
    }
    const checked = checkFields(spec.fields, req.body, new Set(site.media.map((m) => m.file)));
    if (!checked.ok) {
      sendJson(res, { ok: false, code: "invalid", field: checked.field, error: checked.error }, 400);
      return;
    }
    const now = new Date().toISOString();
    const id = randomUUID().replace(/-/g, "").slice(0, 16);
    const name = String(checked.value[spec.nameField] ?? "");
    await changeSite(editor.label, `Added ${spec.noun} "${name.slice(0, 80)}"${checked.value.published ? "" : " (draft)"}`, (draft) => {
      const item: Item = { ...checked.value, id, createdAt: now, updatedAt: now, ...(checked.value.published ? { publishedAt: now } : {}) };
      if (spec.slugFrom) item.slug = freeSlug(draft[spec.key], String(checked.value[spec.slugFrom] ?? id), id);
      // New posts go first (the blog sorts by date anyway); everything else at the end.
      draft[spec.key] = spec.key === "posts" ? [item, ...draft[spec.key]] : [...draft[spec.key], item];
    });
    sendJson(res, { ...(await editorView(editor)), id });
  }),
);

siteRouter.put(
  "/api/site/admin/items/:list/:id",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    const spec = collectionOf(req, res, editor);
    if (!spec) return;
    const id = param(req.params.id);
    const site = await loadSite();
    const existing = site[spec.key].find((item) => item.id === id);
    if (!existing) {
      sendJson(res, { ok: false, code: "not_found", error: "That isn't there any more. Reload the page." }, 404);
      return;
    }
    const checked = checkFields(spec.fields, req.body, new Set(site.media.map((m) => m.file)));
    if (!checked.ok) {
      sendJson(res, { ok: false, code: "invalid", field: checked.field, error: checked.error }, 400);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const wantedSlug = typeof body.slug === "string" && body.slug.trim() ? body.slug : undefined;
    const now = new Date().toISOString();
    const name = String(checked.value[spec.nameField] ?? "");
    const verb = checked.value.published && !existing.published ? "Showed" : !checked.value.published && existing.published ? "Hid" : "Changed";
    await changeSite(editor.label, `${verb} ${spec.noun} "${name.slice(0, 80)}"`, (draft) => {
      draft[spec.key] = draft[spec.key].map((item) => {
        if (item.id !== id) return item;
        const next: Item = { ...checked.value, id, createdAt: item.createdAt, updatedAt: now };
        const publishedAt = item.publishedAt ?? (checked.value.published ? now : undefined);
        if (publishedAt) next.publishedAt = publishedAt;
        if (spec.slugFrom) next.slug = freeSlug(draft[spec.key], wantedSlug ?? item.slug ?? String(checked.value[spec.slugFrom] ?? id), id);
        return next;
      });
    });
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.delete(
  "/api/site/admin/items/:list/:id",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    const spec = collectionOf(req, res, editor);
    if (!spec) return;
    const id = param(req.params.id);
    const found = await changeSite(editor.label, "", (draft) => {
      const item = draft[spec.key].find((entry) => entry.id === id);
      if (!item) return { ok: false as const };
      draft[spec.key] = draft[spec.key].filter((entry) => entry.id !== id);
      draft.log = [{ at: new Date().toISOString(), who: editor.label, what: `Removed ${spec.noun} "${String(item[spec.nameField] ?? "").slice(0, 80)}"` }, ...draft.log];
      return { ok: true as const };
    });
    if (!found.ok) {
      sendJson(res, { ok: false, code: "not_found", error: "That isn't there any more." }, 404);
      return;
    }
    sendJson(res, await editorView(editor));
  }),
);

// ---------- Pictures ----------

const rawImage = express.raw({ type: () => true, limit: MAX_IMAGE_BYTES + 1024 });

siteRouter.post(
  "/api/site/admin/media",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canUseMedia(editor)) return denied(res);
    // A browser can't send a file to another site's address without CORS (which Mayfly doesn't allow) unless it is
    // a form, and forms can't send these types; Origin is checked for both admin cookies and accounts too.
    if (!/^image\/(png|jpeg|gif|webp)$/.test(String(req.headers["content-type"] ?? ""))) {
      sendJson(res, { ok: false, code: "invalid", error: "Upload a PNG, JPEG, GIF or WebP picture." }, 415);
      return;
    }
    await new Promise<void>((resolve, reject) => rawImage(req, res, (err?: unknown) => (err ? reject(err) : resolve()))).catch(() => {
      req.body = null;
    });
    const bytes = Buffer.isBuffer(req.body) ? req.body : null;
    if (!bytes || !bytes.length) {
      sendJson(res, { ok: false, code: "too_large", error: `Pictures can be up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB.` }, 413);
      return;
    }
    if (bytes.length > MAX_IMAGE_BYTES) {
      sendJson(res, { ok: false, code: "too_large", error: `Pictures can be up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB.` }, 413);
      return;
    }
    const kind = imageKind(bytes);
    if (!kind) {
      sendJson(res, { ok: false, code: "invalid", error: "That file isn't a PNG, JPEG, GIF or WebP picture." }, 400);
      return;
    }
    const site = await loadSite();
    if (site.media.length >= MAX_MEDIA) {
      sendJson(res, { ok: false, code: "full", error: `The library holds ${MAX_MEDIA} pictures. Remove some first.` }, 409);
      return;
    }
    let given = String(req.headers["x-file-name"] ?? "picture");
    try {
      given = decodeURIComponent(given);
    } catch {
      // Keep the name as sent.
    }
    const name = cleanText(given.replace(/[\\/]/g, " "), 120) || "picture";
    const file = await saveImage(bytes, kind.ext);
    await changeSite(editor.label, `Uploaded picture "${name}"`, (draft) => {
      draft.media = [{ file, name, type: kind.type, size: bytes.length, alt: "", uploadedAt: new Date().toISOString(), by: editor.label }, ...draft.media];
    });
    sendJson(res, { ...(await editorView(editor)), file });
  }),
);

siteRouter.patch(
  "/api/site/admin/media/:file",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canUseMedia(editor)) return denied(res);
    const file = param(req.params.file);
    const alt = cleanText((req.body as { alt?: unknown })?.alt, 200);
    const found = await changeSite(editor.label, "", (draft) => {
      if (!draft.media.some((m) => m.file === file)) return { ok: false as const };
      draft.media = draft.media.map((m) => (m.file === file ? { ...m, alt } : m));
      return { ok: true as const };
    });
    if (!found.ok) {
      sendJson(res, { ok: false, code: "not_found", error: "That picture isn't there any more." }, 404);
      return;
    }
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.delete(
  "/api/site/admin/media/:file",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canUseMedia(editor)) return denied(res);
    const file = param(req.params.file);
    const result = await changeSite(editor.label, "", (draft) => {
      const item = draft.media.find((m) => m.file === file);
      if (!item) return { ok: false as const, code: "not_found" };
      const used = mediaUses(draft).get(file);
      if (used?.length) return { ok: false as const, code: "in_use", used };
      draft.media = draft.media.filter((m) => m.file !== file);
      draft.log = [{ at: new Date().toISOString(), who: editor.label, what: `Removed picture "${item.name}"` }, ...draft.log];
      return { ok: true as const };
    });
    if (!result.ok) {
      if (result.code === "in_use") {
        sendJson(res, { ok: false, code: "in_use", error: `This picture is still used on: ${(result.used ?? []).slice(0, 4).join("; ")}. Take it off there first.` }, 409);
      } else {
        sendJson(res, { ok: false, code: "not_found", error: "That picture isn't there any more." }, 404);
      }
      return;
    }
    await deleteImage(file);
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.get(
  "/site-media/:file",
  asyncHandler(async (req, res) => {
    const file = param(req.params.file);
    const site = await loadSite();
    const known = site.media.find((m) => m.file === file);
    const bytes = known ? await readImage(file) : null;
    if (!known || !bytes) {
      res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found");
      return;
    }
    const ext = file.split(".").pop() ?? "";
    res
      .status(200)
      .set({
        "Content-Type": MEDIA_TYPES[ext] ?? "application/octet-stream",
        "Content-Disposition": "inline",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-site",
      })
      .send(bytes);
  }),
);

// ---------- Job applications ----------

const applyJson = jsonBody(`${Math.ceil((MAX_RESUME_BYTES * 4) / 3 / 1024) + 64}kb`);
// 3 applications per address an hour, and 40 an hour from everyone together.
const applyPerAddress = createLimiter(3, 60 * 60 * 1000);
const applyOverall = createLimiter(40, 60 * 60 * 1000);
// 3 confirmations a day to one email address, so the form can't be used to fill a stranger's inbox.
const confirmPerEmail = createLimiter(3, 24 * 60 * 60 * 1000);

siteRouter.post(
  "/api/site/apply",
  applyJson,
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.website === "string" && body.website.trim()) {
      sendJson(res, { ok: true });
      return;
    }
    const site = await loadSite();
    const job = site.jobs.find((item) => item.id === body.jobId && item.published === true);
    const closes = typeof job?.closes === "string" ? Date.parse(`${job.closes}T23:59:59+05:30`) : NaN;
    // A sample opening never takes applications, even if "Taking applications" was ticked: nobody should send a CV to a made-up job.
    if (!job || job.open !== true || job.sample === true || (Number.isFinite(closes) && closes < Date.now())) {
      sendJson(res, { ok: false, code: "closed", error: "This job isn't taking applications any more." }, 409);
      return;
    }
    // Applying needs an account. The page asks for it first; this covers a sign-in that ended while the form was open.
    const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    if (!userId || !(await loadState()).users?.some((user) => user.id === userId)) {
      sendJson(res, { ok: false, code: "signed_out", error: "You're signed out. Sign in again, then send your application." }, 401);
      return;
    }
    const fail = (field: string, error: string) => sendJson(res, { ok: false, code: "invalid", field, error }, 400);
    const name = cleanText(body.name, 200).replace(/\s+/g, " ");
    if (!name) return fail("name", "Enter your name.");
    if (name.length > 80) return fail("name", "Keep your name under 80 characters.");
    const email = cleanEmail(body.email);
    if (!email) return fail("email", "Enter an email address like name@example.com.");
    const phone = cleanText(body.phone, 100);
    if (phone && !/^\+?[0-9 ()-]{6,24}$/.test(phone)) return fail("phone", "Enter a phone number with digits only, like +91 98765 43210.");
    const linkRaw = cleanText(body.link, 500);
    const link = linkRaw ? safeHref(linkRaw) : "";
    if (linkRaw && (!link || !/^https?:/.test(link))) return fail("link", "Use a web address starting with https://, like your LinkedIn or portfolio.");
    const note = cleanText(body.note, 10000, true);
    if (note.length > 3000) return fail("note", "Keep your note under 3,000 characters.");
    let resume: Buffer | null = null;
    let resumeName = "";
    const cv = body.resume && typeof body.resume === "object" ? (body.resume as Record<string, unknown>) : null;
    if (cv && typeof cv.data === "string" && cv.data) {
      if (!/^[A-Za-z0-9+/=]+$/.test(cv.data)) return fail("resume", "Attach your resume as a PDF.");
      resume = Buffer.from(cv.data, "base64");
      if (resume.length > MAX_RESUME_BYTES) return fail("resume", `Your resume can be up to ${MAX_RESUME_BYTES / 1024 / 1024} MB.`);
      if (!isPdf(resume)) return fail("resume", "Attach your resume as a PDF.");
      resumeName = cleanText(String(cv.name ?? "CV.pdf").replace(/[\\/]/g, " "), 120) || "CV.pdf";
    }
    if (!resume && !link) return fail("resume", "Attach your resume as a PDF, or give a link to your LinkedIn or portfolio.");
    if (!applyPerAddress(req.ip ?? "unknown") || !applyOverall("all")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many applications were sent just now. Please try again later." }, 429);
      return;
    }
    const file = resume ? await saveResume(resume) : null;
    const application: JobApplication = {
      id: randomUUID(),
      jobId: job.id,
      jobTitle: String(job.title ?? ""),
      name,
      email,
      phone,
      link: link ?? "",
      note,
      ...(file && resume ? { resume: { file, name: resumeName, size: resume.length } } : {}),
      createdAt: new Date().toISOString(),
      status: "new",
    };
    const dropped: JobApplication[] = [];
    await changeSite("", "", (draft) => {
      const list = [application, ...draft.applications];
      dropped.push(...list.slice(MAX_APPLICATIONS));
      draft.applications = list.slice(0, MAX_APPLICATIONS);
    });
    for (const old of dropped) if (old.resume) await deleteResume(old.resume.file);
    void emailApplication(application, resume).then(() => confirmApplication(application));
    sendJson(res, { ok: true });
  }),
);

/**
 * Emails a saved application, with its resume, to the hiring address. The applicant doesn't wait for it: the
 * application is already in Admin, so a mail problem is only logged (without the applicant's details).
 */
async function emailApplication(application: JobApplication, resume: Buffer | null) {
  const to = applicationRecipients();
  const mail = mailSettings();
  if (to.length === 0 || !mail.ok) return;
  try {
    await sendMail(mail.settings.target, {
      from: mail.settings.from,
      to,
      ...applicationEmail(application),
      ...(resume && application.resume ? { attachments: [{ name: application.resume.name, contentType: "application/pdf", content: resume }] } : {}),
    });
  } catch (error) {
    console.error(`Job application email wasn't sent: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Emails the applicant that their application arrived; replying reaches the hiring address. Sent after the hiring
 * email, not beside it, because some mail services refuse two connections at once. What happened is kept with the
 * application, so Admin shows it. Never throws.
 */
async function confirmApplication(application: JobApplication) {
  const problem = await sendConfirmation(application);
  if (problem) console.error(`Job application confirmation wasn't sent: ${problem}`);
  const confirmation = { at: new Date().toISOString(), ...(problem ? { error: problem.slice(0, 300) } : {}) };
  try {
    await changeSite("", "", (draft) => {
      const saved = draft.applications.find((a) => a.id === application.id);
      if (saved) saved.confirmation = confirmation;
    });
  } catch (error) {
    console.error(`Couldn't save what happened to a confirmation email: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Sends the confirmation. Returns why it wasn't sent, or null once the mail service has taken it. */
async function sendConfirmation(application: JobApplication): Promise<string | null> {
  const mail = mailSettings();
  if (!mail.ok) return mail.problem;
  if (!isMailAddress(application.email)) return "The email address can't be used.";
  if (!confirmPerEmail(application.email.toLowerCase())) return "This address already got 3 confirmations today.";
  try {
    await sendMail(mail.settings.target, {
      from: mail.settings.from,
      to: [application.email],
      ...applicantEmail(application, applicationRecipients()[0]),
    });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

siteRouter.post(
  "/api/site/admin/applications/:id/confirmation",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const id = param(req.params.id);
    const application = (await loadSite()).applications.find((a) => a.id === id);
    if (!application) {
      sendJson(res, { ok: false, code: "not_found", error: "That application isn't there any more." }, 404);
      return;
    }
    await confirmApplication(application);
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.patch(
  "/api/site/admin/applications/:id",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const id = param(req.params.id);
    const status = (req.body as { status?: unknown })?.status;
    if (!APPLICATION_STATUSES.some((s) => s.value === status)) {
      sendJson(res, { ok: false, code: "invalid", error: "Pick a status." }, 400);
      return;
    }
    const tell = status === "rejected" && (req.body as { email?: unknown }).email === true;
    const reason = tell ? cleanText((req.body as { reason?: unknown }).reason, MAX_REJECTION_REASON, true) : "";
    if (tell && (await loadSite()).applications.some((a) => a.id === id && a.rejection && !a.rejection.error)) {
      sendJson(res, { ok: false, code: "told", error: "They've already been emailed about this." }, 409);
      return;
    }
    const found = await changeSite(editor.label, "", (draft) => {
      const app = draft.applications.find((a) => a.id === id);
      if (!app) return { ok: false as const, app: null };
      app.status = status as JobApplication["status"];
      draft.log = [{ at: new Date().toISOString(), who: editor.label, what: `Marked ${app.name}'s application for ${app.jobTitle} as ${APPLICATION_STATUSES.find((s) => s.value === status)?.label}` }, ...draft.log];
      // Before the email goes: two clicks, or two people, can't send it twice.
      if (tell) app.rejection = { at: new Date().toISOString(), ...(reason ? { reason } : {}) };
      return { ok: true as const, app: structuredClone(app) };
    });
    if (!found.ok) {
      sendJson(res, { ok: false, code: "not_found", error: "That application isn't there any more." }, 404);
      return;
    }
    if (tell) {
      const { error } = await mailApplicant(found.app, rejectionEmail(found.app, reason, applicationRecipients()[0]));
      if (error) {
        await changeSite("", "", (draft) => {
          const saved = draft.applications.find((a) => a.id === id);
          if (saved?.rejection) saved.rejection.error = error;
        });
      }
    }
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.delete(
  "/api/site/admin/applications/:id",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const id = param(req.params.id);
    let resumeFile: string | null = null;
    const found = await changeSite(editor.label, "", (draft) => {
      const app = draft.applications.find((a) => a.id === id);
      if (!app) return { ok: false as const };
      resumeFile = app.resume?.file ?? null;
      draft.applications = draft.applications.filter((a) => a.id !== id);
      draft.log = [{ at: new Date().toISOString(), who: editor.label, what: `Deleted ${app.name}'s application for ${app.jobTitle}` }, ...draft.log];
      return { ok: true as const };
    });
    if (!found.ok) {
      sendJson(res, { ok: false, code: "not_found", error: "That application isn't there any more." }, 404);
      return;
    }
    if (resumeFile) await deleteResume(resumeFile);
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.post(
  "/api/site/admin/applications/:id/feedback",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const given = (req.body as { text?: unknown } | undefined)?.text;
    const text = cleanText(given, MAX_FEEDBACK_TEXT + 1, true);
    if (!text || text.length > MAX_FEEDBACK_TEXT) {
      sendJson(res, { ok: false, code: "invalid", field: "text", error: text ? `Keep a note under ${MAX_FEEDBACK_TEXT.toLocaleString("en-IN")} characters.` : "Write something first." }, 400);
      return;
    }
    const result = await changeSite(editor.label, "", (draft) => {
      const app = draft.applications.find((a) => a.id === param(req.params.id));
      if (!app) return { ok: false as const, full: false };
      if ((app.feedback?.length ?? 0) >= MAX_FEEDBACK_NOTES) return { ok: false as const, full: true };
      app.feedback = [...(app.feedback ?? []), { id: randomUUID(), at: new Date().toISOString(), who: editor.label, text }];
      return { ok: true as const, full: false };
    });
    if (!result.ok) {
      sendJson(res, result.full ? { ok: false, code: "invalid", error: `An application can have up to ${MAX_FEEDBACK_NOTES} notes. Delete one you no longer need.` } : GONE, result.full ? 400 : 404);
      return;
    }
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.delete(
  "/api/site/admin/applications/:id/feedback/:nid",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const found = await changeSite(editor.label, "", (draft) => {
      const app = draft.applications.find((a) => a.id === param(req.params.id));
      if (!app?.feedback?.some((note) => note.id === param(req.params.nid))) return { ok: false as const };
      app.feedback = app.feedback.filter((note) => note.id !== param(req.params.nid));
      return { ok: true as const };
    });
    sendJson(res, found.ok ? await editorView(editor) : GONE, found.ok ? 200 : 404);
  }),
);

// Enough for a busy day of hiring, and a stop if something goes wrong.
const hiringEmails = createLimiter(60, 60 * 60 * 1000);

/** Emails an applicant. Returns when, and why it wasn't sent if it wasn't. Never throws. */
async function mailApplicant(application: JobApplication, message: Omit<Mail, "from" | "to">): Promise<{ at: string; error?: string }> {
  const at = new Date().toISOString();
  const mail = mailSettings();
  if (!mail.ok) return { at, error: mail.problem };
  if (!isMailAddress(application.email)) return { at, error: "The email address can't be used." };
  if (!hiringEmails("all")) return { at, error: "Too many emails to applicants in the last hour. Try again later." };
  try {
    await sendMail(mail.settings.target, {
      from: mail.settings.from,
      to: [application.email],
      ...message,
    });
    return { at };
  } catch (error) {
    return { at, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  }
}

const tellApplicant = (application: JobApplication, interview: Interview, change: "new" | "cancelled") =>
  mailApplicant(application, interviewEmail(application, interview, change, applicationRecipients()[0]));

const GONE = { ok: false, code: "not_found", error: "That isn't there any more. Reload the page." };
const YEAR = 366 * 24 * 60 * 60 * 1000;

siteRouter.post(
  "/api/site/admin/applications/:id/interviews",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fail = (field: string, error: string) => sendJson(res, { ok: false, code: "invalid", field, error }, 400);
    const round = cleanText(body.round, 80);
    if (!round) return fail("round", "Give the interview a name, such as Round 1: technical.");
    const at = typeof body.at === "string" ? Date.parse(body.at) : NaN;
    if (!Number.isFinite(at)) return fail("at", "Pick a date and time.");
    if (at < Date.now()) return fail("at", "Pick a time that hasn't passed.");
    if (at > Date.now() + YEAR) return fail("at", "Pick a time within a year.");
    const interview: Interview = { id: randomUUID(), round, at: new Date(at).toISOString(), with: cleanText(body.with, 120), where: cleanText(body.where, 300) };
    const id = param(req.params.id);
    const result = await changeSite(editor.label, "", (draft) => {
      const app = draft.applications.find((a) => a.id === id);
      if (!app) return { ok: false as const, full: false, app: null };
      if ((app.interviews?.length ?? 0) >= MAX_INTERVIEWS) return { ok: false as const, full: true, app: null };
      app.interviews = [...(app.interviews ?? []), interview];
      // Arranging an interview says where the application stands. One that is further along stays there.
      if (["new", "reviewing", "shortlisted", "hold"].includes(app.status)) app.status = "interview";
      draft.log = [{ at: new Date().toISOString(), who: editor.label, what: `Arranged an interview with ${app.name} for ${app.jobTitle}` }, ...draft.log];
      return { ok: true as const, full: false, app: structuredClone(app) };
    });
    if (!result.ok) {
      if (result.full) return fail("round", `An application can have up to ${MAX_INTERVIEWS} interviews.`);
      sendJson(res, GONE, 404);
      return;
    }
    if (body.email === true) {
      const emailed = await tellApplicant(result.app, interview, "new");
      await changeSite("", "", (draft) => {
        const saved = draft.applications.find((a) => a.id === id)?.interviews?.find((i) => i.id === interview.id);
        if (saved) saved.emailed = emailed;
      });
    }
    sendJson(res, await editorView(editor));
  }),
);

siteRouter.patch(
  "/api/site/admin/applications/:id/interviews/:iid",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const outcome = (req.body as { outcome?: unknown } | undefined)?.outcome;
    const known = INTERVIEW_OUTCOMES.find((o) => o.value === outcome);
    if (outcome !== null && !known) {
      sendJson(res, { ok: false, code: "invalid", error: "Pick how it went." }, 400);
      return;
    }
    const found = await changeSite(editor.label, "", (draft) => {
      const interview = draft.applications.find((a) => a.id === param(req.params.id))?.interviews?.find((i) => i.id === param(req.params.iid));
      if (!interview) return { ok: false as const };
      if (known) interview.outcome = known.value;
      else delete interview.outcome;
      return { ok: true as const };
    });
    sendJson(res, found.ok ? await editorView(editor) : GONE, found.ok ? 200 : 404);
  }),
);

siteRouter.delete(
  "/api/site/admin/applications/:id/interviews/:iid",
  content,
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const found = await changeSite(editor.label, "", (draft) => {
      const app = draft.applications.find((a) => a.id === param(req.params.id));
      const interview = app?.interviews?.find((i) => i.id === param(req.params.iid));
      if (!app || !interview) return { ok: false as const, app: null, interview: null };
      const before = structuredClone(app);
      app.interviews = app.interviews?.filter((i) => i.id !== interview.id);
      draft.log = [{ at: new Date().toISOString(), who: editor.label, what: `Cancelled an interview with ${app.name} for ${app.jobTitle}` }, ...draft.log];
      return { ok: true as const, app: before, interview };
    });
    if (!found.ok) {
      sendJson(res, GONE, 404);
      return;
    }
    let problem: string | undefined;
    // Nothing to tell about one that is already over.
    if ((req.body as { email?: unknown } | undefined)?.email === true && Date.parse(found.interview.at) > Date.now()) {
      problem = (await tellApplicant(found.app, found.interview, "cancelled")).error;
    }
    sendJson(res, { ...(await editorView(editor)), ...(problem ? { mailProblem: problem } : {}) });
  }),
);

siteRouter.get(
  "/api/site/admin/applications/:id/cv",
  asyncHandler(async (req, res) => {
    const editor = await editorFor(req, res);
    if (!editor) return;
    if (!canSeeApplications(editor)) return denied(res);
    const app = (await loadSite()).applications.find((a) => a.id === param(req.params.id));
    const bytes = app?.resume ? await readResume(app.resume.file) : null;
    if (!app?.resume || !bytes) {
      sendJson(res, { ok: false, code: "not_found", error: "There's no CV for this application." }, 404);
      return;
    }
    const safeName = app.resume.name.replace(/[^\w .()-]/g, "_").replace(/\.pdf$/i, "") + ".pdf";
    res
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        // Always downloaded, never opened as a page of this site.
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      })
      .send(bytes);
  }),
);

// ---------- Who may edit ----------

siteRouter.put(
  "/api/site/admin/staff",
  content,
  asyncHandler(async (req, res) => {
    if (!isAdminRequest(req)) {
      sendJson(res, { ok: false, code: "forbidden", error: "Only the Mayfly admin can change who edits the website." }, 403);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = cleanEmail(body.email);
    const role = body.role as SiteRole;
    if (!SITE_ROLES.includes(role)) {
      sendJson(res, { ok: false, code: "invalid", field: "role", error: "Pick a role." }, 400);
      return;
    }
    const user = email ? (await loadState()).users?.find((item) => item.email === email) : undefined;
    if (!user) {
      sendJson(
        res,
        { ok: false, code: "invalid", field: "email", error: "No account has that email. Make one first (Admin → People → Add client, or they sign up), then give it a role here." },
        400,
      );
      return;
    }
    if (user.teamOwnerId) {
      sendJson(res, { ok: false, code: "invalid", field: "email", error: "That account is a member of a client's team. Use a separate account for website work." }, 400);
      return;
    }
    await changeSite("Admin", `Gave ${user.email} the ${ROLE_LABELS[role]} role`, (draft) => {
      const others = draft.staff.filter((member) => member.userId !== user.id);
      draft.staff = [...others, { userId: user.id, role, addedAt: new Date().toISOString() }];
    });
    sendJson(res, await editorView({ admin: true, label: "Admin" }));
  }),
);

siteRouter.delete(
  "/api/site/admin/staff/:userId",
  asyncHandler(async (req, res) => {
    if (!isAdminRequest(req)) {
      sendJson(res, { ok: false, code: "forbidden", error: "Only the Mayfly admin can change who edits the website." }, 403);
      return;
    }
    const userId = param(req.params.userId);
    const users = (await loadState()).users ?? [];
    const found = await changeSite("Admin", "", (draft) => {
      if (!draft.staff.some((member) => member.userId === userId)) return { ok: false as const };
      draft.staff = draft.staff.filter((member) => member.userId !== userId);
      const user = users.find((item) => item.id === userId);
      draft.log = [{ at: new Date().toISOString(), who: "Admin", what: `Took website access from ${user?.email ?? user?.name ?? "a removed account"}` }, ...draft.log];
      return { ok: true as const };
    });
    if (!found.ok) {
      sendJson(res, { ok: false, code: "not_found", error: "That person doesn't have website access." }, 404);
      return;
    }
    sendJson(res, await editorView({ admin: true, label: "Admin" }));
  }),
);

/** For the account menu: whether this signed-in account may open Admin → Website, and as what. */
siteRouter.get(
  "/api/site/access",
  asyncHandler(async (req, res) => {
    if (isAdminRequest(req)) {
      sendJson(res, { ok: true, access: "admin" });
      return;
    }
    const userId = userIdFromSession(cookieFrom(req.headers.cookie, USER_COOKIE));
    const staff = userId ? (await loadSite()).staff.find((member) => member.userId === userId) : undefined;
    sendJson(res, { ok: true, access: staff ? staff.role : null });
  }),
);

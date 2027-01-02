"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { AdminIcon } from "@/components/admin-frame";
import { AppShell } from "@/components/app-shell";
import { RichText } from "@/components/rich-text";
import { CONTENT_MENU, type ContentSectionId } from "@/lib/content-menu";
import { mediaUrl } from "@/lib/rich-text";
import { slideSection } from "@/lib/section-slide";
import { ApplicantFeedback, HiringOverview, Interviews, RejectApplicant, type ApplicationsShown } from "@/components/hiring";
import {
  applicationMatches,
  APPLICATION_STATUSES,
  COLLECTIONS,
  LEGAL_FIELDS,
  LEGAL_KEYS,
  LEGAL_LABELS,
  pageFields,
  PAGE_LABELS,
  PAGE_PATHS,
  PAGE_ROLES,
  ROLE_HELP,
  ROLE_LABELS,
  SITE_ROLES,
  type CollectionKey,
  type CollectionSpec,
  type FieldSpec,
  type Item,
  type JobApplication,
  type LegalKey,
  type MediaItem,
  type PageKey,
  type SiteRole,
} from "@/lib/site-content";

/**
 * Admin → Website: the content manager for the public website. The Mayfly admin sees everything; accounts the admin
 * gave a website role see only what that role may change (the server checks every change again). Forms are drawn
 * from the same field lists the server checks against (src/lib/site-content.ts). CSS prefix `wa-`.
 */

type EditorInfo = { admin: boolean; role: SiteRole | null; label: string };
type Media = MediaItem & { usedIn: string[] };
type StaffRow = { userId: string; role: SiteRole; name: string; email: string | null; addedAt: string };
type View = {
  editor: EditorInfo;
  site: {
    pages: Record<PageKey, Record<string, unknown>>;
    legal: Record<LegalKey, Record<string, unknown>>;
    media: Media[];
    applications: JobApplication[];
    log: { at: string; who: string; what: string }[];
  } & Record<CollectionKey, Item[]>;
  staff?: StaffRow[];
};

type BoardParts = {
  page?: PageKey;
  legal?: boolean;
  collections?: CollectionKey[];
  hiring?: boolean;
  applications?: boolean;
  media?: boolean;
  access?: boolean;
  log?: boolean;
};
type Board = (typeof CONTENT_MENU)[number] & BoardParts;

/** What each section of the menu edits: one per public page, with the lists that belong on that page. */
const BOARD_PARTS: Record<ContentSectionId, BoardParts> = {
  home: { page: "home" },
  about: { page: "about", collections: ["team", "milestones"] },
  services: { page: "services", collections: ["services"] },
  careers: { page: "careers", collections: ["jobs"] },
  blog: { page: "blog", collections: ["posts"] },
  contact: { page: "contact" },
  clients: { page: "clients", collections: ["clients"] },
  testimonials: { page: "testimonials", collections: ["testimonials"] },
  faq: { page: "faq", collections: ["faqs"] },
  legal: { legal: true },
  hiring: { hiring: true },
  applications: { applications: true },
  media: { media: true },
  access: { access: true },
  log: { log: true },
};
const BOARDS: Board[] = CONTENT_MENU.map((item) => ({ ...item, ...BOARD_PARTS[item.id] }));

const BOARD_HELP: Partial<Record<string, string>> = {
  home: "Headings, the company line and the announcement. FAQs, reviews and client logos you mark for the home page show there too.",
  about: "The company introduction, story, mission, values, services, and commitment, then the people and the timeline.",
  services: "The introduction, then each service or product, its picture and the price visitors read. The amounts people are charged are set in Billing.",
  blog: "The introduction, then each article, announcement or company news post. Add a cover picture or a video on the post.",
  careers: "The page starts with your open roles: add each one under Job openings. How we hire and Working with us come after them. The banner picture shows beside Working with us. People apply on the job page; their applications are under Job applications.",
  contact: "The introduction, email addresses, phone, hours and address on Contact us.",
  clients: "The introduction, then each client or partner, with a logo.",
  testimonials: "The introduction, then each review, rating and photo.",
  faq: "The introduction, then each question and answer.",
};

/** Old links from the previous menu. */
const HASH_ALIAS: Record<string, string> = {
  pages: "home",
  posts: "blog",
  jobs: "careers",
  faqs: "faq",
  team: "about",
  milestones: "about",
};

const COLLECTION_LIVE: Partial<Record<CollectionKey, string>> = {
  services: "/services",
  posts: "/blog",
  jobs: "/careers",
  clients: "/clients",
  testimonials: "/testimonials",
  faqs: "/faq",
  team: "/about",
  milestones: "/about",
};

const COLLECTION_PATHS: Partial<Record<CollectionKey, (item: Item) => string>> = {
  services: (item) => `/services#${String(item.slug ?? "")}`,
  posts: (item) => `/blog/${String(item.slug ?? "")}`,
  jobs: (item) => `/careers/${String(item.slug ?? "")}`,
  clients: () => "/clients",
  testimonials: () => "/testimonials",
  faqs: () => "/faq",
  team: () => "/about",
  milestones: () => "/about",
};

function mayRole(editor: EditorInfo, roles: SiteRole[]) {
  return editor.admin || (editor.role !== null && roles.includes(editor.role));
}

function boardsFor(editor: EditorInfo): Board[] {
  return BOARDS.filter((board) => {
    if (board.page && mayRole(editor, PAGE_ROLES[board.page])) return true;
    if (board.collections?.some((key) => mayRole(editor, COLLECTIONS.find((spec) => spec.key === key)?.roles ?? []))) return true;
    if (board.legal && mayRole(editor, ["editor"])) return true;
    if (board.media && mayRole(editor, ["editor", "writer"])) return true;
    if ((board.applications || board.hiring) && mayRole(editor, ["editor", "hiring"])) return true;
    if (board.access && editor.admin) return true;
    if (board.log && mayRole(editor, ["editor"])) return true;
    return false;
  });
}

async function call(method: string, url: string, body?: unknown, raw?: { type: string; name: string; data: Blob }) {
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: raw ? { "content-type": raw.type, "x-file-name": encodeURIComponent(raw.name) } : body === undefined ? undefined : { "content-type": "application/json" },
    body: raw ? raw.data : body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as Partial<View> & { ok?: boolean; error?: string; field?: string; code?: string; id?: string; file?: string };
  return { status: response.status, json };
}

/** Forms on screen, and whether each holds changes that aren't saved. */
const openForms = new Set<{ current: boolean }>();
/** Call before showing something else in place of a form. False means the person chose to stay with their changes. */
function mayLeaveForm() {
  return ![...openForms].some((dirty) => dirty.current) || window.confirm("Leave without saving? The changes you made on this page will be lost.");
}

export function SiteAdmin() {
  const [view, setView] = useState<View | null>(null);
  const [problem, setProblem] = useState<{ status: number; text: string } | null>(null);
  const [section, setSection] = useState<string>("home");
  /** What the hiring overview asked to see in Job applications. */
  const [shown, setShown] = useState<ApplicationsShown>({});
  const shownSection = useRef(section);
  shownSection.current = section;

  const load = useCallback(async () => {
    const { status, json } = await call("GET", "/api/site/admin");
    if (status !== 200 || !json.ok) {
      setProblem({ status, text: json.error ?? "The website editor didn't load. Reload the page." });
      return;
    }
    setProblem(null);
    setView(json as View);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sections = useMemo(() => (view ? boardsFor(view.editor) : []), [view]);

  useEffect(() => {
    if (!sections.length) return;
    const fromHash = HASH_ALIAS[window.location.hash.slice(1)] ?? window.location.hash.slice(1);
    const wanted = sections.find((s) => s.id === fromHash)?.id;
    setSection((current) => wanted ?? (sections.some((s) => s.id === current) ? current : sections[0].id));
    const onHash = () => {
      const id = HASH_ALIAS[window.location.hash.slice(1)] ?? window.location.hash.slice(1);
      if (id === shownSection.current || !sections.some((s) => s.id === id)) return;
      if (mayLeaveForm()) slideSection(() => setSection(id));
      else history.replaceState(null, "", `#${shownSection.current}`);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [sections]);

  function go(id: string) {
    if (id !== section && !mayLeaveForm()) return;
    history.replaceState(null, "", `#${id}`);
    if (id !== section) slideSection(() => setSection(id));
  }

  const groups = [...new Set(sections.map((s) => s.group))];

  return (
    <AppShell active="website">
      <div className="wa">
        <header className="wa-head">
          <div>
            <h1 className="md-dup-title">Content</h1>
            <p>Every public page is here. Edit the words, pictures, services, blog, jobs, clients, reviews and FAQs. A saved change is on the website straight away.</p>
          </div>
          {view ? (
            <p className="wa-who">
              {view.editor.admin ? "Admin: everything" : `${ROLE_LABELS[view.editor.role as SiteRole]}: ${ROLE_HELP[view.editor.role as SiteRole]}`}
            </p>
          ) : null}
        </header>
        {problem ? (
          <div className="wa-problem" role="alert">
            <p>{problem.text}</p>
            {problem.status === 401 ? (
              <p>
                <a href="/signin?next=/admin/website">Sign in</a> or <a href="/signin?tab=admin&next=/admin/website">sign in as the admin</a>.
              </p>
            ) : null}
          </div>
        ) : null}
        {!view && !problem ? <p className="wa-loading">Loading…</p> : null}
        {view ? (
          <div className="wa-layout md-sub-layout">
            <nav className="wa-nav md-sub-nav" aria-label="Website sections">
              <label className="wa-nav-select md-sub-select">
                <span className="wa-sr">Section</span>
                <select value={section} onChange={(event) => go(event.target.value)}>
                  {groups.map((group) => (
                    <optgroup key={group} label={group}>
                      {sections
                        .filter((s) => s.group === group)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <div className="wa-nav-list md-sub-list">
                <p className="md-sub-title">Content</p>
                {groups.map((group) => (
                  <div key={group} role="group" aria-label={group}>
                    <p aria-hidden="true">{group}</p>
                    <div>
                      {sections
                        .filter((s) => s.group === group)
                        .map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            aria-current={s.id === section ? "page" : undefined}
                            data-name={s.label}
                            style={{ "--n": sections.indexOf(s) + 1 } as CSSProperties}
                            onClick={() => go(s.id)}
                          >
                            <AdminIcon name={s.icon} />
                            {s.label}
                            {s.id === "applications" && view.site.applications.some((a) => a.status === "new") ? (
                              <span className="wa-badge">
                                {view.site.applications.filter((a) => a.status === "new").length}
                                <span className="wa-sr"> new</span>
                              </span>
                            ) : null}
                          </button>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </nav>
            <div className="wa-main md-sub-page">
              {sections
                .filter((board) => board.id === section)
                .map((board) =>
                  board.page || board.collections ? (
                    <PageBoard key={board.id} board={board} view={view} onView={setView} onOpen={go} />
                  ) : board.hiring ? (
                    <HiringOverview
                      key={board.id}
                      jobs={view.site.jobs}
                      applications={view.site.applications}
                      onOpen={(show) => {
                        setShown(show);
                        go("applications");
                      }}
                    />
                  ) : board.applications ? (
                    <ApplicationsSection key={board.id} view={view} onView={setView} show={shown} />
                  ) : (
                    <div key={board.id} className="wa-card">
                      {board.legal ? <LegalSection view={view} onView={setView} /> : null}
                      {board.media ? <MediaSection view={view} onView={setView} /> : null}
                      {board.access ? <AccessSection view={view} onView={setView} /> : null}
                      {board.log ? <LogSection view={view} /> : null}
                    </div>
                  ),
                )}
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

// ---------- Forms ----------

type FormProps = {
  fields: FieldSpec[];
  initial: Record<string, unknown>;
  media: Media[];
  onUpload: (file: File) => Promise<string | null>;
  onSave: (value: Record<string, unknown>) => Promise<{ error?: string; field?: string } | null>;
  saveLabel?: string;
  extra?: ReactNode;
  onCancel?: () => void;
  onDelete?: () => void;
};

function toForm(fields: FieldSpec[], initial: Record<string, unknown>) {
  const value: Record<string, unknown> = {};
  for (const field of fields) {
    const v = initial[field.key];
    if (field.kind === "flag") value[field.key] = v === true;
    else if (field.kind === "lines") value[field.key] = Array.isArray(v) ? v.join("\n") : "";
    else if (field.kind === "rating") value[field.key] = typeof v === "number" ? String(v) : "";
    else value[field.key] = typeof v === "string" ? v : "";
  }
  return value;
}

function fromForm(fields: FieldSpec[], value: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const v = value[field.key];
    if (field.kind === "rating") out[field.key] = v ? Number(v) : undefined;
    else out[field.key] = v;
  }
  return out;
}

/** Tick boxes and choices (Type) have no empty state and decide what is live, so "Clear all fields" leaves them. */
const clearable = (field: FieldSpec) => field.kind !== "flag" && field.kind !== "choice";

function EditForm({ fields, initial, media, onUpload, onSave, saveLabel = "Save", extra, onCancel, onDelete }: FormProps) {
  const [value, setValue] = useState(() => toForm(fields, initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const dirty = useRef(false);
  /** What the boxes held before "Clear all fields", until the next edit or save, so clearing can be undone. */
  const [cleared, setCleared] = useState<{ value: Record<string, unknown>; dirty: boolean } | null>(null);
  const hasText = fields.some((field) => clearable(field) && Boolean(value[field.key]));

  /** Empties the boxes on screen only. The website keeps its text until Save. */
  function clearAll() {
    setCleared({ value, dirty: dirty.current });
    dirty.current = true;
    setSaved(false);
    setError(null);
    setValue((prev) => ({ ...prev, ...Object.fromEntries(fields.filter(clearable).map((field) => [field.key, ""])) }));
  }
  function undoClear() {
    if (!cleared) return;
    dirty.current = cleared.dirty;
    setValue(cleared.value);
    setCleared(null);
  }

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    openForms.add(dirty);
    return () => {
      window.removeEventListener("beforeunload", warn);
      openForms.delete(dirty);
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const result: { error?: string; field?: string } | null = await onSave(fromForm(fields, value)).catch(() => ({ error: "Not saved. Check your connection and try again." }));
    setBusy(false);
    if (result?.error) {
      setError({ text: result.error, field: result.field });
      document.getElementById(`wa-f-${result.field}`)?.focus();
      return;
    }
    dirty.current = false;
    setCleared(null);
    setSaved(true);
  }

  return (
    <form className="wa-form" onSubmit={submit} noValidate>
      {fields.map((field) => (
        <FieldInput
          key={field.key}
          field={field}
          value={value[field.key]}
          invalid={error?.field === field.key}
          media={media}
          onUpload={onUpload}
          onChange={(next) => {
            dirty.current = true;
            setSaved(false);
            setCleared(null);
            setValue((prev) => ({ ...prev, [field.key]: next }));
          }}
        />
      ))}
      {extra}
      {error ? (
        <p className="wa-error" role="alert">
          {error.text}
        </p>
      ) : null}
      <div className="wa-actions">
        <button type="submit" className="lp-btn" disabled={busy}>
          {busy ? "Saving…" : saveLabel}
        </button>
        {onCancel ? (
          <button type="button" className="lp-btn-ghost" onClick={onCancel}>
            {saved ? "Back to the list" : "Cancel"}
          </button>
        ) : null}
        <button type="button" className="lp-btn-ghost" onClick={cleared ? undoClear : clearAll} disabled={busy || (!cleared && !hasText)}>
          {cleared ? "Undo clear" : "Clear all fields"}
        </button>
        {saved ? (
          <span className="wa-saved" role="status">
            Saved
          </span>
        ) : null}
        {cleared ? (
          <span className="wa-help" role="status">
            Cleared here only. The website doesn&apos;t change until you save.
          </span>
        ) : null}
        {onDelete ? (
          <button type="button" className="wa-delete" onClick={onDelete}>
            Delete
          </button>
        ) : null}
      </div>
    </form>
  );
}

function FieldInput({
  field,
  value,
  invalid,
  media,
  onUpload,
  onChange,
}: {
  field: FieldSpec;
  value: unknown;
  invalid: boolean;
  media: Media[];
  onUpload: (file: File) => Promise<string | null>;
  onChange: (value: unknown) => void;
}) {
  const id = `wa-f-${field.key}`;
  const help = "help" in field && field.help ? <small className="wa-help">{field.help}</small> : null;
  const common = { id, "aria-invalid": invalid || undefined };
  const label = (
    <span className="wa-label">
      {field.label}
      {"required" in field && field.required ? null : field.kind === "flag" ? null : <small> (optional)</small>}
    </span>
  );
  switch (field.kind) {
    case "flag":
      return (
        <label className="wa-check" htmlFor={id}>
          <input type="checkbox" {...common} checked={value === true} onChange={(event) => onChange(event.target.checked)} />
          <span>
            {field.label}
            {help}
          </span>
        </label>
      );
    case "choice":
      return (
        <label className="wa-field" htmlFor={id}>
          {label}
          <select {...common} value={typeof value === "string" && value ? value : field.options[0].value} onChange={(event) => onChange(event.target.value)}>
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {help}
        </label>
      );
    case "rating":
      return (
        <label className="wa-field" htmlFor={id}>
          {label}
          <select {...common} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)}>
            <option value="">No rating</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={String(n)}>
                {"★".repeat(n)} ({n})
              </option>
            ))}
          </select>
          {help}
        </label>
      );
    case "long":
    case "lines":
      return (
        <label className="wa-field" htmlFor={id}>
          {label}
          <textarea {...common} rows={field.kind === "long" ? field.rows ?? 3 : 4} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />
          {help}
        </label>
      );
    case "rich":
      return <RichField field={field} id={id} invalid={invalid} value={String(value ?? "")} media={media} onUpload={onUpload} onChange={onChange} label={label} help={help} />;
    case "image":
      return (
        <div className="wa-field">
          {label}
          <ImagePicker id={id} value={typeof value === "string" ? value : ""} media={media} onUpload={onUpload} onChange={onChange} />
          {help}
        </div>
      );
    default:
      return (
        <label className="wa-field" htmlFor={id}>
          {label}
          <input
            {...common}
            type={field.kind === "date" ? "date" : field.kind === "email" ? "email" : field.kind === "link" || field.kind === "video" ? "url" : "text"}
            placeholder={"placeholder" in field ? field.placeholder : field.kind === "video" ? "https://www.youtube.com/watch?v=…" : undefined}
            maxLength={field.kind === "text" ? field.max : 500}
            value={String(value ?? "")}
            onChange={(event) => onChange(event.target.value)}
          />
          {help}
        </label>
      );
  }
}

function RichField({
  field,
  id,
  invalid,
  value,
  media,
  onUpload,
  onChange,
  label,
  help,
}: {
  field: Extract<FieldSpec, { kind: "rich" }>;
  id: string;
  invalid: boolean;
  value: string;
  media: Media[];
  onUpload: (file: File) => Promise<string | null>;
  onChange: (value: string) => void;
  label: ReactNode;
  help: ReactNode;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const [picking, setPicking] = useState(false);

  function wrap(before: string, after = before, placeholder = "text") {
    const area = ref.current;
    if (!area) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const chosen = value.slice(start, end) || placeholder;
    const next = `${value.slice(0, start)}${before}${chosen}${after}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(start + before.length, start + before.length + chosen.length);
    });
  }
  function block(prefix: string) {
    const area = ref.current;
    if (!area) return;
    const start = value.lastIndexOf("\n", area.selectionStart - 1) + 1;
    onChange(`${value.slice(0, start)}${prefix}${value.slice(start)}`);
    requestAnimationFrame(() => area.focus());
  }
  function link() {
    const href = window.prompt("Link to (https://… or a page here like /contact)");
    if (href) wrap("[", `](${href.trim()})`, "link text");
  }
  function insertPicture(file: string) {
    const area = ref.current;
    const at = area ? area.selectionEnd : value.length;
    const alt = media.find((m) => m.file === file)?.alt ?? "";
    onChange(`${value.slice(0, at).replace(/\s*$/, "")}\n\n![${alt}](media:${file})\n\n${value.slice(at).replace(/^\s*/, "")}`);
    setPicking(false);
  }

  return (
    <div className="wa-field">
      <label htmlFor={id}>{label}</label>
      <div className="wa-rich-bar" role="toolbar" aria-label={`${field.label} formatting`}>
        <button type="button" onClick={() => block("## ")} title="Heading">
          H
        </button>
        <button type="button" onClick={() => wrap("**")} title="Bold">
          <strong>B</strong>
        </button>
        <button type="button" onClick={() => wrap("*")} title="Italic">
          <em>I</em>
        </button>
        <button type="button" onClick={() => block("- ")} title="Bullet list">
          • List
        </button>
        <button type="button" onClick={() => block("1. ")} title="Numbered list">
          1. List
        </button>
        <button type="button" onClick={() => block("> ")} title="Quote">
          “ Quote
        </button>
        <button type="button" onClick={link} title="Link">
          Link
        </button>
        <button type="button" onClick={() => setPicking((open) => !open)} title="Picture" aria-expanded={picking}>
          Picture
        </button>
        <button type="button" className="wa-rich-preview" aria-pressed={preview} onClick={() => setPreview((on) => !on)}>
          {preview ? "Edit" : "Preview"}
        </button>
      </div>
      {picking ? <MediaGrid media={media} onPick={insertPicture} onUpload={onUpload} /> : null}
      {preview ? (
        <div className="wa-rich-show">{value.trim() ? <RichText source={value} /> : <p className="wa-help">Nothing written yet.</p>}</div>
      ) : (
        <textarea ref={ref} id={id} aria-invalid={invalid || undefined} rows={field.rows ?? 8} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
      <small className="wa-help">
        A blank line starts a new paragraph. ## Heading, - bullet, **bold**, *italic*, [text](https://link). HTML is shown as plain text.
        {"help" in field && field.help ? ` ${field.help}` : ""}
      </small>
    </div>
  );
}

function ImagePicker({ id, value, media, onUpload, onChange }: { id: string; value: string; media: Media[]; onUpload: (file: File) => Promise<string | null>; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="wa-image" id={id}>
      {value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={mediaUrl(value)} alt="" />
      ) : (
        <span className="wa-image-none">No picture</span>
      )}
      <div className="wa-image-actions">
        <button type="button" className="lp-btn-ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {value ? "Change" : "Choose a picture"}
        </button>
        {value ? (
          <button type="button" className="lp-btn-ghost" onClick={() => onChange("")}>
            Remove
          </button>
        ) : null}
      </div>
      {open ? (
        <MediaGrid
          media={media}
          selected={value}
          onUpload={onUpload}
          onPick={(file) => {
            onChange(file);
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function UploadButton({ onUpload, onDone }: { onUpload: (file: File) => Promise<string | null>; onDone?: (file: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className="lp-btn wa-upload">
      {busy ? "Uploading…" : "Upload a picture"}
      <input
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        disabled={busy}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          const saved = await onUpload(file);
          setBusy(false);
          if (saved && onDone) onDone(saved);
        }}
      />
    </label>
  );
}

function MediaGrid({ media, selected, onPick, onUpload }: { media: Media[]; selected?: string; onPick: (file: string) => void; onUpload: (file: File) => Promise<string | null> }) {
  return (
    <div className="wa-media-pick">
      <UploadButton onUpload={onUpload} onDone={onPick} />
      {media.length ? (
        <ul className="wa-media-grid">
          {media.map((item) => (
            <li key={item.file}>
              <button type="button" onClick={() => onPick(item.file)} aria-pressed={item.file === selected} title={item.name}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaUrl(item.file)} alt={item.alt || item.name} loading="lazy" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wa-help">No pictures yet. Upload one: PNG, JPEG, GIF or WebP, up to 3 MB.</p>
      )}
    </div>
  );
}

function useUpload(onView: (view: View) => void) {
  return useCallback(
    async (file: File) => {
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
        window.alert("Choose a PNG, JPEG, GIF or WebP picture.");
        return null;
      }
      if (file.size > 3 * 1024 * 1024) {
        window.alert("Pictures can be up to 3 MB.");
        return null;
      }
      const { json } = await call("POST", "/api/site/admin/media", undefined, { type: file.type, name: file.name, data: file });
      if (!json.ok) {
        window.alert(json.error ?? "The picture wasn't uploaded.");
        return null;
      }
      onView(json as View);
      return json.file ?? null;
    },
    [onView],
  );
}

function saveWith(onView: (view: View) => void, method: string, url: string) {
  return async (value: Record<string, unknown>) => {
    const { json } = await call(method, url, value);
    if (!json.ok) return { error: json.error ?? "Not saved.", field: json.field };
    onView(json as View);
    return null;
  };
}

// ---------- Sections ----------

type SectionProps = { view: View; onView: (view: View) => void };

function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="wa-section-head">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

function PageBoard({ board, view, onView, onOpen }: SectionProps & { board: Board; onOpen: (id: string) => void }) {
  const page = board.page;
  const canEditPage = Boolean(page && mayRole(view.editor, PAGE_ROLES[page]));
  const upload = useUpload(onView);
  const fields = page ? pageFields(page).filter((field) => page !== "home" || field.key !== "banner") : [];
  const collections = (board.collections ?? [])
    .map((key) => COLLECTIONS.find((spec) => spec.key === key))
    .filter((spec): spec is CollectionSpec => Boolean(spec && mayRole(view.editor, spec.roles)));
  const newApplications = view.site.applications.filter((item) => item.status === "new").length;
  return (
    <div className="wa-board">
      {BOARD_HELP[board.id] ? <p className="wa-help wa-board-help">{BOARD_HELP[board.id]}</p> : null}
      {canEditPage && page ? (
        <section className="wa-card">
          <SectionHead title={`${PAGE_LABELS[page]} — headings and text`}>
            <a className="wa-view-link" href={PAGE_PATHS[page]} target="_blank" rel="noopener">
              View live ↗
            </a>
          </SectionHead>
          <EditForm key={page} fields={fields} initial={view.site.pages[page]} media={view.site.media} onUpload={upload} onSave={saveWith(onView, "PUT", `/api/site/admin/pages/${page}`)} />
        </section>
      ) : null}
      {collections.map((spec) => (
        <div key={spec.key} className="wa-card">
          <CollectionSection spec={spec} view={view} onView={onView} />
        </div>
      ))}
      {board.id === "careers" && mayRole(view.editor, ["editor", "hiring"]) ? (
        <p className="wa-help">
          <button type="button" className="wa-text-btn" onClick={() => onOpen("applications")}>
            Job applications{newApplications ? ` (${newApplications} new)` : ""}
          </button>
        </p>
      ) : null}
    </div>
  );
}

function LegalSection({ view, onView }: SectionProps) {
  const [page, setPage] = useState<LegalKey>("privacy");
  const upload = useUpload(onView);
  const current = view.site.legal[page];
  return (
    <section>
      <SectionHead title="Privacy and Terms">
        <a className="wa-view-link" href={`/${page}`} target="_blank" rel="noopener">
          View live ↗
        </a>
      </SectionHead>
      <div className="wa-tabs" role="tablist" aria-label="Legal pages">
        {LEGAL_KEYS.map((key) => (
          <button key={key} type="button" role="tab" aria-selected={key === page} onClick={() => {
              if (key !== page && mayLeaveForm()) setPage(key);
            }}>
            {LEGAL_LABELS[key]} {view.site.legal[key].published ? "· shown" : "· hidden"}
          </button>
        ))}
      </div>
      <p className="wa-note">
        Edit the policy here. Tick "A lawyer has reviewed this text" and "Show on the website" to publish your version. Until both are on, visitors see the starting text.
      </p>
      {current.published ? null : <p className="wa-help">Your version is hidden. Visitors still see the starting text.</p>}
      <EditForm key={page} fields={LEGAL_FIELDS} initial={current} media={view.site.media} onUpload={upload} onSave={saveWith(onView, "PUT", `/api/site/admin/legal/${page}`)} />
    </section>
  );
}

function CollectionSection({ spec, view, onView }: SectionProps & { spec: CollectionSpec }) {
  const items = view.site[spec.key];
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const upload = useUpload(onView);
  const current = editing && editing !== "new" ? items.find((item) => item.id === editing) : undefined;

  async function remove(item: Item) {
    if (!window.confirm(`Delete ${spec.noun} "${String(item[spec.nameField] ?? "")}"? This can't be undone.`)) return;
    const { json } = await call("DELETE", `/api/site/admin/items/${spec.key}/${item.id}`);
    if (!json.ok) {
      window.alert(json.error ?? "Not deleted.");
      return;
    }
    onView(json as View);
    setEditing(null);
  }

  async function move(index: number, by: number) {
    const ids = items.map((item) => item.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setBusy(true);
    const { json } = await call("POST", `/api/site/admin/items/${spec.key}/order`, { ids });
    setBusy(false);
    if (json.ok) onView(json as View);
  }

  if (editing === "new" || current) {
    const slugField = spec.slugFrom && current ? (
      <SlugNote spec={spec} item={current} />
    ) : null;
    return (
      <section>
        <SectionHead title={current ? `Edit ${spec.noun}` : `New ${spec.noun}`}>
          {current && COLLECTION_PATHS[spec.key] && current.published ? (
            <a className="wa-view-link" href={COLLECTION_PATHS[spec.key]!(current)} target="_blank" rel="noopener">
              View live ↗
            </a>
          ) : null}
        </SectionHead>
        <EditForm
          key={editing}
          fields={spec.fields}
          initial={current ?? { published: false, open: true }}
          media={view.site.media}
          onUpload={upload}
          extra={slugField}
          saveLabel={current ? "Save" : `Add ${spec.noun}`}
          onCancel={() => setEditing(null)}
          onDelete={current ? () => void remove(current) : undefined}
          onSave={async (value) => {
            if (current) return saveWith(onView, "PUT", `/api/site/admin/items/${spec.key}/${current.id}`)(value);
            const { json } = await call("POST", `/api/site/admin/items/${spec.key}`, value);
            if (!json.ok) return { error: json.error ?? "Not saved.", field: json.field };
            onView(json as View);
            if (json.id) setEditing(json.id);
            return null;
          }}
        />
      </section>
    );
  }

  const shown = filter ? items.filter((item) => String(item[spec.nameField] ?? "").toLowerCase().includes(filter.toLowerCase())) : items;
  return (
    <section>
      <SectionHead title={spec.title}>
        <span className="wa-section-actions">
          {COLLECTION_LIVE[spec.key] ? (
            <a className="wa-view-link" href={COLLECTION_LIVE[spec.key]} target="_blank" rel="noopener">
              View live ↗
            </a>
          ) : null}
          <button type="button" className="lp-btn" onClick={() => setEditing("new")} disabled={items.length >= spec.max}>
            Add {spec.noun}
          </button>
        </span>
      </SectionHead>
      <p className="wa-help">{spec.help}</p>
      {items.length > 8 ? (
        <label className="wa-field wa-filter">
          <span className="wa-sr">Find</span>
          <input type="search" placeholder={`Find a ${spec.noun}`} value={filter} onChange={(event) => setFilter(event.target.value)} />
        </label>
      ) : null}
      {shown.length ? (
        <ul className="wa-list">
          {shown.map((item) => {
            const index = items.indexOf(item);
            return (
              <li key={item.id}>
                <div className="wa-list-main">
                  <button type="button" className="wa-list-name" onClick={() => setEditing(item.id)}>
                    {String(item[spec.nameField] ?? "Untitled")}
                  </button>
                  <span className="wa-chip" data-on={item.published ? "1" : undefined}>
                    {item.published ? "Shown" : "Draft"}
                  </span>
                  {spec.key === "jobs" && item.published ? <span className="wa-chip">{item.open ? "Taking applications" : "Not taking applications"}</span> : null}
                  {(item.featured && !item.sample) || item.home ? <span className="wa-chip">On home page</span> : null}
                  {item.sample ? <span className="wa-chip wa-chip-sample">Placeholder</span> : null}
                </div>
                <div className="wa-list-actions">
                  {spec.key !== "posts" && !filter ? (
                    <>
                      <button type="button" aria-label="Move up" disabled={busy || index === 0} onClick={() => void move(index, -1)}>
                        ↑
                      </button>
                      <button type="button" aria-label="Move down" disabled={busy || index === items.length - 1} onClick={() => void move(index, 1)}>
                        ↓
                      </button>
                    </>
                  ) : null}
                  <button type="button" onClick={() => setEditing(item.id)}>
                    Edit
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="wa-empty">{items.length ? "Nothing matches." : `No ${spec.title.toLowerCase()} yet.`}</p>
      )}
    </section>
  );
}

function SlugNote({ spec, item }: { spec: CollectionSpec; item: Item }) {
  const base = spec.key === "posts" ? "/blog/" : spec.key === "jobs" ? "/careers/" : "/services#";
  return (
    <p className="wa-help">
      Web address: <code>{`${base}${String(item.slug ?? "")}`}</code>. It stays the same when you change the title, so links people shared keep
      working.
    </p>
  );
}

const when = (at: string) => new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function ApplicationsSection({ view, onView, show = {} }: SectionProps & { show?: ApplicationsShown }) {
  const apps = view.site.applications;
  const [job, setJob] = useState(show.job ?? "");
  const [status, setStatusFilter] = useState<string>(show.status ?? "");
  const jobs = [...new Map(apps.map((a) => [a.jobId, a.jobTitle])).entries()];
  const [search, setSearch] = useState("");
  /** Whose "Not this time" form is open: it asks whether to tell them before anything is saved. */
  const [rejecting, setRejecting] = useState("");
  const shown = apps.filter((a) => (!job || a.jobId === job) && (!status || a.status === status) && applicationMatches(a, search));
  const [sending, setSending] = useState("");
  const [picked, setPicked] = useState(show.id ?? "");
  const details = useRef<HTMLElement>(null);
  // The first one, until someone is picked; also after a delete or a change of job.
  const current = shown.find((a) => a.id === picked) ?? shown[0];

  function pick(app: JobApplication) {
    setPicked(app.id);
    // Phones show the details below the list.
    if (window.matchMedia("(max-width: 900px)").matches) details.current?.scrollIntoView({ block: "start" });
  }

  async function confirmAgain(app: JobApplication) {
    setSending(app.id);
    try {
      const { json } = await call("POST", `/api/site/admin/applications/${app.id}/confirmation`, {});
      if (json.ok) onView(json as View);
      else window.alert(json.error ?? "Not sent.");
    } finally {
      setSending("");
    }
  }

  async function setStatus(app: JobApplication, status: string) {
    setRejecting(status === "rejected" ? app.id : "");
    if (status === "rejected") return;
    const { json } = await call("PATCH", `/api/site/admin/applications/${app.id}`, { status });
    if (json.ok) onView(json as View);
    else window.alert(json.error ?? "Not saved.");
  }
  async function remove(app: JobApplication) {
    if (!window.confirm(`Delete ${app.name}'s application and CV? This can't be undone.`)) return;
    const { json } = await call("DELETE", `/api/site/admin/applications/${app.id}`);
    if (json.ok) onView(json as View);
    else window.alert(json.error ?? "Not deleted.");
  }

  return (
    <div className="wa-split">
      <section className="wa-people" aria-label="Applicants">
        <div className="wa-people-head">
          <h2>Job applications</h2>
          <p>From the forms on each job&apos;s page.</p>
          {apps.length > 1 ? (
            <label className="wa-field">
              <span className="wa-sr">Find an applicant</span>
              <input type="search" placeholder="Find a name, email, skill or note" value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
          ) : null}
          {jobs.length > 1 ? (
            <label className="wa-field">
              <span className="wa-sr">Job</span>
              <select value={job} onChange={(event) => setJob(event.target.value)}>
                <option value="">All jobs</option>
                {jobs.map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {apps.length > 1 ? (
            <label className="wa-field">
              <span className="wa-sr">Status</span>
              <select value={status} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">Every status ({apps.length})</option>
                {APPLICATION_STATUSES.map((item) => {
                  const n = apps.filter((a) => a.status === item.value).length;
                  return n || item.value === status ? (
                    <option key={item.value} value={item.value}>
                      {item.label} ({n})
                    </option>
                  ) : null;
                })}
              </select>
            </label>
          ) : null}
        </div>
        {shown.length ? (
          <ul>
            {shown.map((app) => (
              <li key={app.id}>
                <button type="button" aria-current={app.id === current?.id ? "true" : undefined} onClick={() => pick(app)}>
                  <span>
                    <b>{app.name}</b>
                    <small>{app.jobTitle}</small>
                  </span>
                  <span>
                    <small>{new Date(app.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</small>
                    <em data-new={app.status === "new" ? "1" : undefined}>{APPLICATION_STATUSES.find((status) => status.value === app.status)?.label}</em>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wa-people-none">{apps.length ? search ? "Nobody matches. Search looks at what people typed and your notes, not inside their CV." : "Nobody matches. Pick another job or status." : "No applications yet."}</p>
        )}
      </section>
      <section className="wa-person" aria-label="Application details" ref={details}>
        {current ? (
          <>
            <div className="wa-person-row wa-person-head">
              <div>
                <h3>{current.name}</h3>
                <p>
                  {current.jobTitle}, applied {when(current.createdAt)}
                </p>
              </div>
              <label>
                <span>Status</span>
                <select aria-label={`Status of ${current.name}'s application`} value={rejecting === current.id ? "rejected" : current.status} onChange={(event) => void setStatus(current, event.target.value)}>
                  {APPLICATION_STATUSES.map((status) => (
                    <option key={status.value} value={status.value}>
                      {status.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {rejecting === current.id ? (
              <RejectApplicant
                key={`reject-${current.id}`}
                application={current}
                onCancel={() => setRejecting("")}
                onView={(next) => {
                  setRejecting("");
                  onView(next as View);
                }}
              />
            ) : current.status === "rejected" ? (
              <div className="wa-person-row wa-person-line">
                <div role="status">
                  <b>{current.rejection && !current.rejection.error ? "Told by email" : "Not told yet"}</b>
                  <p data-failed={current.rejection?.error ? "1" : undefined}>
                    {!current.rejection
                      ? `${current.name} hasn't had an email about this from here.`
                      : current.rejection.error
                        ? `Not sent: ${current.rejection.error}`
                        : `On ${when(current.rejection.at)}${current.rejection.reason ? `: “${current.rejection.reason}”` : ", without a reason."}`}
                  </p>
                </div>
                {!current.rejection || current.rejection.error ? (
                  <button type="button" className="lp-btn-ghost" onClick={() => setRejecting(current.id)}>
                    Email them
                  </button>
                ) : null}
              </div>
            ) : null}
            {current.resume ? (
              <div className="wa-person-row wa-person-cv">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h5" />
                </svg>
                <div>
                  <b>CV</b>
                  <p>{Math.max(1, Math.round(current.resume.size / 1024))} KB</p>
                </div>
                <a className="lp-btn" href={`/api/site/admin/applications/${current.id}/cv`}>
                  Download CV
                </a>
              </div>
            ) : null}
            <dl>
              <div>
                <dt>Email</dt>
                <dd>
                  <a href={`mailto:${current.email}`}>{current.email}</a>
                </dd>
              </div>
              {current.phone ? (
                <div>
                  <dt>Phone</dt>
                  <dd>{current.phone}</dd>
                </div>
              ) : null}
              {current.link ? (
                <div>
                  <dt>Profile</dt>
                  <dd>
                    <a href={current.link} target="_blank" rel="noopener noreferrer nofollow">
                      Profile link ↗
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
            {current.note ? <p className="wa-app-note">{current.note}</p> : null}
            <Interviews key={`interviews-${current.id}`} application={current} onView={(next) => onView(next as View)} />
            <ApplicantFeedback key={`feedback-${current.id}`} application={current} onView={(next) => onView(next as View)} />
            <div className="wa-person-row wa-person-line">
              <div role="status">
                <b>Confirmation email</b>
                <p data-failed={current.confirmation?.error ? "1" : undefined}>
                  {!current.confirmation
                    ? "No record."
                    : current.confirmation.error
                      ? `Not sent: ${current.confirmation.error}`
                      : `Handed to your mail service on ${when(current.confirmation.at)}. If it didn't arrive, check spam.`}
                </p>
              </div>
              <button type="button" className="lp-btn-ghost" disabled={sending !== ""} onClick={() => void confirmAgain(current)}>
                {sending === current.id ? "Sending…" : current.confirmation && !current.confirmation.error ? "Send again" : "Send now"}
              </button>
            </div>
            <div className="wa-person-row wa-person-line">
              <p>Delete applications you no longer need: they hold people&apos;s personal details.</p>
              <button type="button" className="wa-delete" onClick={() => void remove(current)}>
                Delete
              </button>
            </div>
          </>
        ) : (
          <p className="wa-person-none">{apps.length ? "Pick someone to see their details." : "When someone applies on a job's page, their details show here."}</p>
        )}
      </section>
    </div>
  );
}

function MediaSection({ view, onView }: SectionProps) {
  const upload = useUpload(onView);
  async function saveAlt(item: Media, alt: string) {
    if (alt === item.alt) return;
    const { json } = await call("PATCH", `/api/site/admin/media/${item.file}`, { alt });
    if (json.ok) onView(json as View);
  }
  async function remove(item: Media) {
    if (!window.confirm(`Delete "${item.name}"?`)) return;
    const { json } = await call("DELETE", `/api/site/admin/media/${item.file}`);
    if (json.ok) onView(json as View);
    else window.alert(json.error ?? "Not deleted.");
  }
  return (
    <section>
      <SectionHead title="Pictures">
        <UploadButton onUpload={upload} />
      </SectionHead>
      <p className="wa-help">
        PNG, JPEG, GIF or WebP, up to 3 MB each. Describe each picture for people who can&apos;t see it. For videos, paste a YouTube or Vimeo link
        in a page or post instead.
      </p>
      {view.site.media.length ? (
        <ul className="wa-media-list">
          {view.site.media.map((item) => (
            <li key={item.file}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mediaUrl(item.file)} alt="" loading="lazy" />
              <div>
                <p className="wa-media-name">{item.name}</p>
                <p className="wa-help">
                  {Math.max(1, Math.round(item.size / 1024))} KB · {item.usedIn.length ? `Used on ${item.usedIn.slice(0, 2).join("; ")}${item.usedIn.length > 2 ? "…" : ""}` : "Not used yet"}
                </p>
                <label className="wa-field">
                  <span className="wa-label">Description</span>
                  <input defaultValue={item.alt} maxLength={200} onBlur={(event) => void saveAlt(item, event.target.value.trim())} />
                </label>
                <button type="button" className="wa-delete" onClick={() => void remove(item)} disabled={item.usedIn.length > 0} title={item.usedIn.length ? "Take it off the pages using it first" : undefined}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wa-empty">No pictures yet.</p>
      )}
    </section>
  );
}

function AccessSection({ view, onView }: SectionProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<SiteRole>("editor");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { json } = await call("PUT", "/api/site/admin/staff", { email, role });
    setBusy(false);
    if (!json.ok) {
      setError(json.error ?? "Not saved.");
      return;
    }
    setEmail("");
    onView(json as View);
  }
  async function remove(row: StaffRow) {
    if (!window.confirm(`Take website access away from ${row.email ?? row.name}?`)) return;
    const { json } = await call("DELETE", `/api/site/admin/staff/${row.userId}`);
    if (json.ok) onView(json as View);
  }
  return (
    <section>
      <SectionHead title="Who can edit" />
      <p className="wa-help">
        Give people in your team a role so they can edit the website without the admin token. They sign in with their own Mayfly account and see
        Content in their menu. Only you, the admin, can change this list.
      </p>
      <ul className="wa-roles">
        {SITE_ROLES.map((key) => (
          <li key={key}>
            <strong>{ROLE_LABELS[key]}</strong>: {ROLE_HELP[key]}
          </li>
        ))}
      </ul>
      <form className="wa-form wa-access-form" onSubmit={add}>
        <label className="wa-field">
          <span className="wa-label">Their account&apos;s email</span>
          <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="wa-field">
          <span className="wa-label">Role</span>
          <select value={role} onChange={(event) => setRole(event.target.value as SiteRole)}>
            {SITE_ROLES.map((key) => (
              <option key={key} value={key}>
                {ROLE_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="lp-btn" disabled={busy}>
          Give access
        </button>
      </form>
      {error ? (
        <p className="wa-error" role="alert">
          {error}
        </p>
      ) : null}
      {view.staff?.length ? (
        <ul className="wa-list">
          {view.staff.map((row) => (
            <li key={row.userId}>
              <div className="wa-list-main">
                <span className="wa-list-name wa-plain">
                  {row.name} {row.email ? <small>{row.email}</small> : null}
                </span>
                <span className="wa-chip" data-on="1">
                  {ROLE_LABELS[row.role]}
                </span>
              </div>
              <div className="wa-list-actions">
                <button type="button" onClick={() => void remove(row)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wa-empty">Only you can edit the website now.</p>
      )}
    </section>
  );
}

function LogSection({ view }: { view: View }) {
  return (
    <section>
      <SectionHead title="Change log" />
      <p className="wa-help">The last 100 changes to the website, and who made them.</p>
      {view.site.log.length ? (
        <ul className="wa-log">
          {view.site.log.map((entry, index) => (
            <li key={`${entry.at}-${index}`}>
              <time dateTime={entry.at}>{new Date(entry.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</time>
              <span>{entry.what}</span>
              <small>{entry.who}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wa-empty">No changes yet.</p>
      )}
    </section>
  );
}

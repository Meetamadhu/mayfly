import { isPaused, type User } from "./accounts";
import { createDoc } from "./doc-store";
import { ledgerOf } from "./ledger";
import { cleanText, safeHref } from "./site-content";
import type { State } from "./store";

/**
 * Announcements: one message from the admin to many of Mayfly's own users, by email, as a phone or browser
 * notification, or both. It only ever goes to people with an account here. There is no way to add a list of addresses,
 * which keeps Mayfly's mail from being treated as spam. server/lib/announcer.ts does the sending.
 */
export const AUDIENCES = [
  { id: "all", label: "Everyone", help: "Clients and their team members" },
  { id: "clients", label: "Clients", help: "Account owners, without their team members" },
  { id: "payg", label: "Pay as you go", help: "Clients who pay" },
  { id: "sandbox", label: "Sandbox", help: "Clients on the free plan" },
  { id: "no-repository", label: "No repository yet", help: "Clients who signed up and stopped there" },
  { id: "chosen", label: "People I pick", help: "Choose them by name" },
] as const;
export type AudienceId = (typeof AUDIENCES)[number]["id"];

export type AnnouncementText = { title: string; body: string; button?: { text: string; href: string } };
export type AnnouncementStatus = "sending" | "done" | "stopped" | "held";
export type Announcement = AnnouncementText & {
  id: string;
  createdAt: string;
  finishedAt?: string;
  audience: AudienceId;
  channels: { email: boolean; push: boolean };
  /** Also to addresses nobody has confirmed. */
  unconfirmed: boolean;
  status: AnnouncementStatus;
  /** Why Mayfly stopped by itself ("held"). */
  problem?: string;
  total: number;
  /** People still to come, by account id. */
  queue: string[];
  emailed: number;
  notified: number;
  failed: { name: string; reason: string }[];
  failures: number;
  /** Nothing could reach them: no address, unsubscribed since, account gone. */
  skipped: number;
};

export const MAX_TITLE = 120;
export const MAX_BODY = 5000;
const KEPT = 100;
const KEPT_FAILURES = 50;

export function checkText(raw: unknown): { ok: true; value: AnnouncementText } | { ok: false; field: string; error: string } {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const title = cleanText(body.title, MAX_TITLE + 1);
  if (!title) return { ok: false, field: "title", error: "Give it a title." };
  if (title.length > MAX_TITLE) return { ok: false, field: "title", error: `Keep the title under ${MAX_TITLE} characters.` };
  const text = cleanText(body.body, MAX_BODY + 1, true);
  if (!text) return { ok: false, field: "body", error: "Write the message." };
  if (text.length > MAX_BODY) return { ok: false, field: "body", error: `Keep the message under ${MAX_BODY.toLocaleString("en-IN")} characters.` };
  const button = (body.button && typeof body.button === "object" ? body.button : {}) as Record<string, unknown>;
  const label = cleanText(button.text, 40);
  const link = cleanText(button.href, 500);
  if (!label && !link) return { ok: true, value: { title, body: text } };
  if (!label) return { ok: false, field: "buttonText", error: "Say what the button is called, or take its link out." };
  const href = safeHref(link);
  if (!href || !/^(https:\/\/|\/)/.test(href)) return { ok: false, field: "buttonHref", error: "The button needs a link that starts with https:// or, for a page here, with /." };
  return { ok: true, value: { title, body: text, button: { text: label, href } } };
}

export function audienceOf(state: State, audience: AudienceId, chosen: string[] = []): User[] {
  const users = (state.users ?? []).filter((user) => !isPaused(state.users, user.id));
  const clients = () => users.filter((user) => !user.teamOwnerId);
  const plan = (id: string) => clients().filter((user) => (ledgerOf(state, user.id).plan?.id ?? "sandbox") === id);
  switch (audience) {
    case "all":
      return users;
    case "clients":
      return clients();
    case "payg":
      return plan("payg");
    case "sandbox":
      return plan("sandbox");
    case "no-repository": {
      const owners = new Set(Object.values(state.repoOwners ?? {}));
      return clients().filter((user) => !owners.has(user.id));
    }
    case "chosen": {
      const ids = new Set(chosen);
      return users.filter((user) => ids.has(user.id));
    }
  }
}

/** Why this person can't be emailed, or null when they can. */
export function emailBlock(user: User, unconfirmed: boolean): "none" | "unsubscribed" | "unconfirmed" | null {
  if (!user.email) return "none";
  if (user.emailOptOut) return "unsubscribed";
  if (user.emailUnverified && !unconfirmed) return "unconfirmed";
  return null;
}

// ---------- Words ----------

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const firstName = (name: string) => name.trim().split(/\s+/)[0]?.slice(0, 40) || "there";
export const withName = (text: string, name: string) => text.replace(/\{\{\s*name\s*\}\}/gi, () => firstName(name));

export function announcementEmail(text: AnnouncementText, to: { name: string }, links: { baseUrl: string; unsubscribe: string }) {
  const title = withName(text.title, to.name);
  const body = withName(text.body, to.name);
  const href = text.button ? (text.button.href.startsWith("/") ? `${links.baseUrl}${text.button.href}` : text.button.href) : "";
  const why = "You're getting this because you have a Mayfly account.";
  const plain = [body, ...(text.button ? [`${text.button.text}: ${href}`] : []), "The Mayfly team", `--\n${why}\nStop these emails: ${links.unsubscribe}`].join("\n\n");
  const paragraphs = body
    .split(/\n{2,}/)
    .map((part) => `<p style="margin:0 0 16px">${escapeHtml(part).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escapeHtml(title)}</h1>
${paragraphs}
${text.button ? `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 22px;background:#3ddbb0;color:#0b1322;font-weight:bold;text-decoration:none;border-radius:8px">${escapeHtml(text.button.text)}</a></p>` : ""}
<p style="margin:0">The Mayfly team</p>
</div>
<p style="max-width:520px;margin:16px auto 0;font-size:13px;color:#5b6b80;text-align:center">${why} <a href="${escapeHtml(links.unsubscribe)}" style="color:#0e5f52">Stop these emails</a></p>
</body></html>`;
  return { subject: title, text: plain, html };
}

/** A notification has room for a title and about two lines. */
export function announcementNotice(text: AnnouncementText, to: { name: string }) {
  const body = withName(text.body, to.name).replace(/\s+/g, " ").trim();
  return { title: withName(text.title, to.name), body: body.length > 160 ? `${body.slice(0, 159)}…` : body, url: text.button?.href ?? "/board" };
}

// ---------- What is kept ----------

const whole = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0);
const isDate = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));

export function asAnnouncements(value: unknown): Announcement[] {
  if (!Array.isArray(value)) return [];
  const list: Announcement[] = [];
  for (const raw of value) {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const text = checkText(r);
    const audience = AUDIENCES.find((item) => item.id === r.audience)?.id;
    if (!text.ok || !audience || typeof r.id !== "string" || !isDate(r.createdAt)) continue;
    const channels = (r.channels && typeof r.channels === "object" ? r.channels : {}) as Record<string, unknown>;
    const failed = (Array.isArray(r.failed) ? r.failed : []).flatMap((item) => {
      const f = (item ?? {}) as Record<string, unknown>;
      return typeof f.name === "string" && typeof f.reason === "string" ? [{ name: f.name.slice(0, 120), reason: f.reason.slice(0, 300) }] : [];
    });
    const problem = cleanText(r.problem, 300);
    list.push({
      ...text.value,
      id: r.id.slice(0, 64),
      createdAt: r.createdAt,
      ...(isDate(r.finishedAt) ? { finishedAt: r.finishedAt } : {}),
      audience,
      channels: { email: channels.email === true, push: channels.push === true },
      unconfirmed: r.unconfirmed === true,
      status: r.status === "sending" || r.status === "stopped" || r.status === "held" ? r.status : "done",
      ...(problem ? { problem } : {}),
      total: whole(r.total),
      queue: (Array.isArray(r.queue) ? r.queue : []).filter((id): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id)),
      emailed: whole(r.emailed),
      notified: whole(r.notified),
      failed: failed.slice(0, KEPT_FAILURES),
      failures: whole(r.failures),
      skipped: whole(r.skipped),
    });
  }
  return list.slice(0, KEPT);
}

const store = createDoc<Announcement[]>("announcements", asAnnouncements);
export const loadAnnouncements = store.load;

export const addAnnouncement = (item: Announcement) =>
  store.change((list) => {
    list.unshift(item);
    list.length = Math.min(list.length, KEPT);
  });

/** Changes one; null when it isn't there. */
export const changeAnnouncement = <R>(id: string, edit: (item: Announcement) => R) =>
  store.change((list) => {
    const item = list.find((one) => one.id === id);
    return item ? edit(item) : null;
  });

export function noteFailure(item: Announcement, name: string, reason: string) {
  item.failures += 1;
  if (item.failed.length < KEPT_FAILURES) item.failed.push({ name, reason: reason.slice(0, 300) });
}

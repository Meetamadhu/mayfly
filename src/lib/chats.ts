import { randomUUID } from "node:crypto";
import { createDoc } from "./doc-store";

/**
 * Live chat: one conversation between each signed-in person and the Mayfly team. Only those two sides ever see it.
 * Messages are plain text. Old ones go: the newest 500 of each conversation are kept, and a conversation nobody has
 * written in for a year is removed.
 */
export type ChatMessage = { id: string; at: string; from: "client" | "team"; text: string };
export type Chat = {
  userId: string;
  messages: ChatMessage[];
  /** The time of the newest message each side has seen. */
  clientRead: string;
  teamRead: string;
};
export type Chats = Record<string, Chat>;

export const MAX_CHAT_TEXT = 2000;
const KEPT_MESSAGES = 500;
const MAX_CHATS = 5000;
const IDLE_MS = 365 * 86_400_000;
const NEVER = "1970-01-01T00:00:00.000Z";

const isDate = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));

export function cleanChatText(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

export function asChats(value: unknown, nowMs = Date.now()): Chats {
  const chats: Chats = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return chats;
  for (const [userId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[\w-]{1,64}$/.test(userId) || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const messages = (Array.isArray(r.messages) ? r.messages : []).flatMap((item): ChatMessage[] => {
      const m = (item ?? {}) as Record<string, unknown>;
      const text = cleanChatText(m.text).slice(0, MAX_CHAT_TEXT);
      return typeof m.id === "string" && isDate(m.at) && text ? [{ id: m.id.slice(0, 64), at: m.at, from: m.from === "team" ? "team" : "client", text }] : [];
    });
    const last = messages[messages.length - 1];
    if (!last || nowMs - Date.parse(last.at) > IDLE_MS) continue;
    chats[userId] = { userId, messages: messages.slice(-KEPT_MESSAGES), clientRead: isDate(r.clientRead) ? r.clientRead : NEVER, teamRead: isDate(r.teamRead) ? r.teamRead : NEVER };
  }
  return chats;
}

const store = createDoc<Chats>("chats", (raw) => asChats(raw));
export const loadChats = store.load;

/** What the other side wrote that this side hasn't seen. */
export function unreadOf(chat: Chat | undefined, side: "client" | "team") {
  if (!chat) return 0;
  const seen = side === "client" ? chat.clientRead : chat.teamRead;
  return chat.messages.filter((message) => message.from !== side && message.at > seen).length;
}

/** Conversations with something new for the team. */
export const waitingChats = (chats: Chats) => Object.values(chats).filter((chat) => unreadOf(chat, "team") > 0).length;

/** Adds a message. `first` is true when the other side had nothing unread before it, so it is told once, not every time. */
export function addChatMessage(userId: string, from: ChatMessage["from"], text: string) {
  return store.change((chats) => {
    const known = Object.hasOwn(chats, userId);
    if (!known && Object.keys(chats).length >= MAX_CHATS) {
      const oldest = Object.values(chats).sort((a, b) => lastAt(a).localeCompare(lastAt(b)))[0];
      delete chats[oldest.userId];
    }
    const chat = known ? chats[userId] : (chats[userId] = { userId, messages: [], clientRead: NEVER, teamRead: NEVER });
    const other = from === "client" ? "team" : "client";
    const first = unreadOf(chat, other) === 0;
    // Always after the last one, even when two come in the same millisecond, so "seen up to" is never in doubt.
    const at = new Date(Math.max(Date.now(), Date.parse(lastAt(chat)) + 1)).toISOString();
    const message: ChatMessage = { id: randomUUID(), at, from, text };
    chat.messages = [...chat.messages, message].slice(-KEPT_MESSAGES);
    // Writing an answer means having read what was asked.
    if (from === "client") chat.clientRead = at;
    else chat.teamRead = at;
    return { message, first };
  });
}

const lastAt = (chat: Chat) => chat.messages[chat.messages.length - 1]?.at ?? NEVER;

export async function markChatRead(userId: string, side: "client" | "team") {
  const chat = (await loadChats())[userId];
  if (unreadOf(chat, side) === 0) return;
  await store.change((chats) => {
    if (!Object.hasOwn(chats, userId)) return;
    if (side === "client") chats[userId].clientRead = lastAt(chats[userId]);
    else chats[userId].teamRead = lastAt(chats[userId]);
  });
}

export async function deleteChat(userId: string) {
  if (!Object.hasOwn(await loadChats(), userId)) return false;
  return store.change((chats) => delete chats[userId]);
}

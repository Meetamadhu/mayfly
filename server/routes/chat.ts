import express, { Router, type Request, type Response } from "express";
import type { User } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { sendAlert } from "@/lib/alerts";
import { addChatMessage, cleanChatText, deleteChat, loadChats, markChatRead, MAX_CHAT_TEXT, unreadOf } from "@/lib/chats";
import { getConfig } from "@/lib/config";
import { contactRecipients, createLimiter } from "@/lib/contact";
import { mailSettings, sendMail, type Mail } from "@/lib/mailer";
import { loadState } from "@/lib/store";
import { notify } from "../lib/push";
import { unconfirmed } from "../lib/confirm-email";
import { asyncHandler, sendJson } from "../lib/respond";
import { seenNow, isHere } from "../lib/presence";
import { requireAdmin } from "../middleware/require-admin";
import { viewingAs } from "../middleware/view-as";
import { currentUser } from "./auth";

/**
 * Live chat between a signed-in person and the Mayfly team.
 *   GET    /api/chat                 ?peek=1 only how many are unread; otherwise the conversation, now read
 *   POST   /api/chat                 { text }; needs a confirmed email, when this server can send one a code
 *   GET    /api/admin/chats          every conversation, newest first
 *   GET    /api/admin/chats/:id      one of them, now read
 *   POST   /api/admin/chats/:id      { text } answers (or starts) one
 *   DELETE /api/admin/chats/:id      deletes one
 * Pages ask again every few seconds while a conversation is open. Whoever isn't there is told once, not at every message:
 * the team by email and in its alerts channel, the client by a notification or an email.
 */
export const chatRouter = Router();

const json = express.json({ limit: "16kb" });
const perPerson = createLimiter(20, 60 * 1000);

const textIn = (req: Request) => cleanChatText((req.body as { text?: unknown } | undefined)?.text);

/** Answers itself when the text can't be used. */
function checked(req: Request, res: Response) {
  const text = textIn(req);
  if (text && text.length <= MAX_CHAT_TEXT) return text;
  sendJson(res, { ok: false, code: "invalid", error: text ? `Keep it under ${MAX_CHAT_TEXT.toLocaleString("en-IN")} characters.` : "Write something first." }, 400);
  return null;
}

/** Without holding up the chat: the message is saved, so a mail problem is only logged. */
function email(to: string[], message: Omit<Mail, "from" | "to">) {
  const mail = mailSettings();
  if (!to.length || !mail.ok) return;
  sendMail(mail.settings.target, { from: mail.settings.from, to, ...message }).catch((error: unknown) => {
    console.error(`Chat email wasn't sent: ${error instanceof Error ? error.message : String(error)}`);
  });
}

const site = () => getConfig().previewBaseUrl.replace(/\/$/, "");

function tellTeam(user: User, text: string) {
  void sendAlert(`chat:${user.id}`, "new chat message", [`${user.name} is asking something in live chat.`], { repeatAfterMs: 10 * 60 * 1000 });
  email(contactRecipients(), {
    subject: `Chat message from ${user.name}`,
    text: [`${user.name}${user.email ? ` (${user.email})` : ""} wrote in live chat:`, text, `Answer: ${site()}/messages#chat`].join("\n\n"),
  });
}

/** Says only that there is a reply. The words stay in Mayfly, since others may see this person's screen or inbox. */
async function tellClient(user: User) {
  const { sent } = await notify(user.id, { title: "Mayfly replied", body: "You have a new reply in your chat with us.", url: "/board?chat=1" });
  if (sent > 0 || !user.email || user.emailUnverified) return;
  email([user.email], {
    subject: "You have a reply from Mayfly",
    text: [`Hi ${user.name.split(/\s+/)[0]},`, "We've replied to your message. Sign in to read it and answer:", `${site()}/board?chat=1`, "The Mayfly team"].join("\n\n"),
  });
}

chatRouter.get(
  "/api/chat",
  asyncHandler(async (req, res) => {
    const user = await currentUser(req);
    if (!user) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in to chat with us." }, 401);
      return;
    }
    const chat = (await loadChats())[user.id];
    if (req.query.peek) {
      sendJson(res, { ok: true, unread: unreadOf(chat, "client") });
      return;
    }
    // An admin looking at the site as this client hasn't read it for them.
    if (!viewingAs(req)) {
      seenNow(user.id);
      await markChatRead(user.id, "client");
    }
    sendJson(res, { ok: true, messages: chat?.messages ?? [], teamRead: chat?.teamRead ?? null, online: isHere(), ...(unconfirmed(user) ? { confirmFirst: true } : {}) });
  }),
);

chatRouter.post(
  "/api/chat",
  json,
  asyncHandler(async (req, res) => {
    const user = await currentUser(req);
    if (!user) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in to chat with us." }, 401);
      return;
    }
    if (!originMatchesHost((name) => req.get(name) ?? null)) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    if (unconfirmed(user)) {
      sendJson(res, { ok: false, code: "confirm_email", error: "Confirm your email first, then you can chat with us." }, 403);
      return;
    }
    const text = checked(req, res);
    if (!text) return;
    if (!perPerson(user.id)) {
      sendJson(res, { ok: false, code: "rate_limited", error: "That's a lot of messages at once. Wait a minute and try again." }, 429);
      return;
    }
    const { message, first } = await addChatMessage(user.id, "client", text);
    seenNow(user.id);
    if (first && !isHere()) tellTeam(user, text);
    sendJson(res, { ok: true, message }, 201);
  }),
);

chatRouter.get(
  "/api/admin/chats",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const [chats, state] = await Promise.all([loadChats(), loadState()]);
    const list = Object.values(chats).map((chat) => {
      const user = state.users?.find((item) => item.id === chat.userId);
      return {
        userId: chat.userId,
        name: user?.name ?? "Deleted account",
        email: user?.email ?? null,
        unread: unreadOf(chat, "team"),
        here: isHere(chat.userId),
        last: chat.messages[chat.messages.length - 1],
      };
    });
    sendJson(res, { ok: true, chats: list.sort((a, b) => b.last.at.localeCompare(a.last.at)) });
  }),
);

chatRouter
  .route("/api/admin/chats/:id")
  .all(requireAdmin)
  .get(
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const chats = await loadChats();
      if (!Object.hasOwn(chats, id)) {
        sendJson(res, { ok: false, code: "not_found", error: "That conversation isn't there any more." }, 404);
        return;
      }
      await markChatRead(id, "team");
      sendJson(res, { ok: true, messages: chats[id].messages, clientRead: chats[id].clientRead });
    }),
  )
  .post(
    json,
    asyncHandler(async (req, res) => {
      const user = (await loadState()).users?.find((item) => item.id === req.params.id);
      if (!user) {
        sendJson(res, { ok: false, code: "not_found", error: "This account was deleted, so there's nobody to answer." }, 404);
        return;
      }
      const text = checked(req, res);
      if (!text) return;
      const { message, first } = await addChatMessage(user.id, "team", text);
      if (first && !isHere(user.id)) void tellClient(user);
      sendJson(res, { ok: true, message }, 201);
    }),
  )
  .delete(
    asyncHandler(async (req, res) => {
      await deleteChat(String(req.params.id));
      sendJson(res, { ok: true });
    }),
  );

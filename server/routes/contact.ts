import express, { Router, type Request, type RequestHandler } from "express";
import { originMatchesHost } from "@/lib/admin";
import {
  addMessage,
  contactEmail,
  contactRecipients,
  createLimiter,
  feedbackEmail,
  feedbackRecipients,
  parseContact,
  parseFeedback,
} from "@/lib/contact";
import { mailSettings, sendMail } from "@/lib/mailer";
import { exclusive, loadState, saveState } from "@/lib/store";
import { requireAdmin } from "../middleware/require-admin";
import { asyncHandler, sendJson } from "../lib/respond";
import { currentUser } from "./auth";

/**
 * Contact us and product feedback, one inbox:
 *   POST   /api/contact                 { name, email, message } from the Contact us page (anyone). Also emailed
 *                                       to CONTACT_EMAIL_TO when that and the mail settings are set.
 *   POST   /api/account/feedback        { rating 1–5, comment?, page? } from a signed-in user; their name and email
 *                                       come from the account (not to be confused with /api/feedback, preview pins).
 *                                       Also emailed to FEEDBACK_EMAIL_TO when that and the mail settings are set.
 *   GET    /api/admin/messages          the saved messages, newest first (admins only)
 *   PATCH  /api/admin/messages/:id      { read: true | false } (admins only)
 *   DELETE /api/admin/messages/:id      remove a message (admins only)
 * The public form only accepts JSON. A browser can't send JSON to another site without CORS, which Mayfly doesn't
 * allow, so other websites can't post into the form for their visitors. Sending is rate limited per address and
 * overall, so the inbox can't be flooded; a hidden "website" field catches simple bots.
 */
export const contactRouter = Router();

const json = express.json({ limit: "8kb" });
const withJson: RequestHandler = (req, res, next) => {
  if (!req.is("application/json")) {
    sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 415);
    return;
  }
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send the form as JSON." }, 400);
      return;
    }
    next();
  });
};

// 3 messages per address in 10 minutes, and 30 an hour from everyone together.
const perAddress = createLimiter(3, 10 * 60 * 1000);
const overall = createLimiter(30, 60 * 60 * 1000);
const BUSY = "Too many messages were sent just now. Please try again in a few minutes.";

contactRouter.post(
  "/api/contact",
  withJson,
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // Filled in only by bots (people never see the field): answer as if it worked and keep nothing.
    if (typeof body.website === "string" && body.website.trim()) {
      sendJson(res, { ok: true });
      return;
    }
    const parsed = parseContact(body);
    if (!parsed.ok) {
      sendJson(res, { ok: false, code: "invalid", field: parsed.field, error: parsed.error }, 400);
      return;
    }
    if (!perAddress(req.ip ?? "unknown") || !overall("all")) {
      sendJson(res, { ok: false, code: "rate_limited", error: BUSY }, 429);
      return;
    }
    const saved = await exclusive(async () => {
      const state = await loadState();
      const added = addMessage(state.messages, parsed.value);
      state.messages = added.messages;
      await saveState(state);
      return added.message;
    });
    emailCopy("Contact", contactRecipients(), contactEmail(saved));
    sendJson(res, { ok: true });
  }),
);

function header(req: Request) {
  return (name: string): string | null => {
    const value = req.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  };
}

contactRouter.post(
  "/api/account/feedback",
  withJson,
  asyncHandler(async (req, res) => {
    const user = await currentUser(req);
    if (!user) {
      sendJson(res, { ok: false, code: "signed_out", error: "Sign in to send feedback." }, 401);
      return;
    }
    if (!originMatchesHost(header(req))) {
      sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
      return;
    }
    const parsed = parseFeedback(req.body);
    if (!parsed.ok) {
      sendJson(res, { ok: false, code: "invalid", field: parsed.field, error: parsed.error }, 400);
      return;
    }
    // The same limits as the Contact us form, counted together, so the inbox can't be flooded either way.
    if (!perAddress(req.ip ?? "unknown") || !overall("all")) {
      sendJson(res, { ok: false, code: "rate_limited", error: BUSY }, 429);
      return;
    }
    const { rating, comment, page } = parsed.value;
    const saved = await exclusive(async () => {
      const state = await loadState();
      const added = addMessage(state.messages, {
        kind: "feedback",
        name: user.name,
        email: user.email ?? (user.githubLogin ? `@${user.githubLogin}` : ""),
        message: comment,
        rating,
        userId: user.id,
        ...(page ? { page } : {}),
      });
      state.messages = added.messages;
      await saveState(state);
      return added.message;
    });
    emailCopy("Feedback", feedbackRecipients(), feedbackEmail(saved));
    sendJson(res, { ok: true });
  }),
);

/**
 * Emails a copy of a saved message without holding up the request; skipped when it has no recipients or mail isn't
 * set up. The message is already in the inbox, so a failure is only logged.
 */
function emailCopy(what: "Contact" | "Feedback", to: string[], email: { subject: string; text: string; replyTo?: string }) {
  if (to.length === 0) return;
  const mail = mailSettings();
  if (!mail.ok) return;
  sendMail(mail.settings.target, { from: mail.settings.from, to, ...email }).catch((error: unknown) => {
    console.error(`${what} email wasn't sent: ${error instanceof Error ? error.message : String(error)}`);
  });
}

contactRouter.get(
  "/api/admin/messages",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const messages = (await loadState()).messages ?? [];
    sendJson(res, { ok: true, messages, unread: messages.filter((m) => !m.read).length });
  }),
);

function idParam(value: string | string[] | undefined) {
  const id = (Array.isArray(value) ? value[0] : value) ?? "";
  return /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

contactRouter.patch(
  "/api/admin/messages/:id",
  requireAdmin,
  withJson,
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const read = (req.body as { read?: unknown } | undefined)?.read;
    if (!id || typeof read !== "boolean") {
      sendJson(res, { ok: false, code: "invalid", error: "Send { read: true } or { read: false }." }, 400);
      return;
    }
    const found = await exclusive(async () => {
      const state = await loadState();
      const messages = state.messages ?? [];
      if (!messages.some((m) => m.id === id)) return false;
      state.messages = messages.map((m) => (m.id === id ? { ...m, read } : m));
      await saveState(state);
      return true;
    });
    if (!found) {
      sendJson(res, { ok: false, code: "not_found", error: "That message isn't there any more." }, 404);
      return;
    }
    sendJson(res, { ok: true });
  }),
);

contactRouter.delete(
  "/api/admin/messages/:id",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    if (!id) {
      sendJson(res, { ok: false, code: "invalid", error: "Unknown message." }, 400);
      return;
    }
    const found = await exclusive(async () => {
      const state = await loadState();
      const messages = state.messages ?? [];
      if (!messages.some((m) => m.id === id)) return false;
      state.messages = messages.filter((m) => m.id !== id);
      await saveState(state);
      return true;
    });
    if (!found) {
      sendJson(res, { ok: false, code: "not_found", error: "That message isn't there any more." }, 404);
      return;
    }
    sendJson(res, { ok: true });
  }),
);

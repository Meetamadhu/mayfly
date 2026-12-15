import express, { Router } from "express";
import { CHAT_CHANNELS, checkHook, maskHook, postChat, type ChatChannel, type ChatHooks } from "@/lib/chat-alerts";
import { ledgerOf, setLedger } from "@/lib/ledger";
import { logAccount } from "@/lib/account-log";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { ledgerForRequest } from "../lib/account";
import { asyncHandler, sendJson } from "../lib/respond";

/**
 * A client's own chat alerts (Discord and Slack incoming webhooks). Only the account owner reaches these: team
 * members and team admins get 403 like other billing settings, and the saved links come back masked, never in full.
 *   GET    /api/chat-alerts                   which channels are set (masked)
 *   PUT    /api/chat-alerts                   { channel, url }  save a link (checked: real Discord / Slack webhooks only)
 *   DELETE /api/chat-alerts/:channel          remove a link
 *   POST   /api/chat-alerts/:channel/test     post a test message to the saved link
 * The admin without a user session gets 400: the server's own alerts use ALERT_WEBHOOK_URL.
 */
export const chatAlertsRouter = Router();

const json = express.json({ limit: "2kb" });
const withJson: express.RequestHandler = (req, res, next) =>
  json(req, res, (err?: unknown) => {
    if (err) {
      sendJson(res, { ok: false, code: "invalid", error: "Send JSON." }, 400);
      return;
    }
    next();
  });

function view(state: State, id: string) {
  const chat = ledgerOf(state, id).chat;
  return {
    ok: true,
    channels: Object.fromEntries(CHAT_CHANNELS.map((channel) => [channel, { set: Boolean(chat?.[channel]), shown: maskHook(chat?.[channel]) }])),
  };
}

function asChannel(value: unknown): ChatChannel | null {
  return value === "discord" || value === "slack" ? value : null;
}

async function owner(req: express.Request, res: express.Response): Promise<{ id: string; userId: string | null } | undefined> {
  const who = await ledgerForRequest(req, res);
  if (!who) return undefined;
  if (who.id === null) {
    sendJson(res, { ok: false, code: "invalid", error: "The server's own alerts go to ALERT_WEBHOOK_URL in .env.local." }, 400);
    return undefined;
  }
  return { id: who.id, userId: who.userId ?? null };
}

function withHook(chat: ChatHooks | undefined, channel: ChatChannel, url: string | undefined): ChatHooks | undefined {
  const next: ChatHooks = { ...(chat ?? {}) };
  if (url) next[channel] = url;
  else delete next[channel];
  return Object.keys(next).length ? next : undefined;
}

const NAME: Record<ChatChannel, string> = { discord: "Discord", slack: "Slack" };

async function saveHook(id: string, userId: string | null, channel: ChatChannel, url: string | undefined) {
  return exclusive(async () => {
    const current = await loadState();
    const before = ledgerOf(current, id).chat;
    setLedger(current, id, { chat: withHook(before, channel, url) });
    if (Boolean(before?.[channel]) !== Boolean(url) || (url && before?.[channel] !== url)) {
      logAccount(current, {
        accountId: id,
        actorId: userId,
        kind: "chat_alerts_changed",
        detail: url ? `${NAME[channel]} alerts turned on` : `${NAME[channel]} alerts turned off`,
      });
    }
    await saveState(current);
    return current;
  });
}

chatAlertsRouter.get(
  "/api/chat-alerts",
  asyncHandler(async (req, res) => {
    const who = await owner(req, res);
    if (!who) return;
    const { id } = who;
    res.setHeader("cache-control", "no-store");
    sendJson(res, view(await loadState(), id));
  }),
);

chatAlertsRouter.put(
  "/api/chat-alerts",
  withJson,
  asyncHandler(async (req, res) => {
    const who = await owner(req, res);
    if (!who) return;
    const { id } = who;
    const body = (req.body ?? {}) as { channel?: unknown; url?: unknown };
    const channel = asChannel(body.channel);
    if (!channel) {
      sendJson(res, { ok: false, code: "invalid", error: "Choose discord or slack." }, 400);
      return;
    }
    const checked = checkHook(channel, body.url);
    if ("error" in checked) {
      sendJson(res, { ok: false, code: "invalid", field: channel, error: checked.error }, 400);
      return;
    }
    sendJson(res, view(await saveHook(id, who.userId, channel, checked.url), id));
  }),
);

chatAlertsRouter.delete(
  "/api/chat-alerts/:channel",
  asyncHandler(async (req, res) => {
    const who = await owner(req, res);
    if (!who) return;
    const { id } = who;
    const channel = asChannel(req.params.channel);
    if (!channel) {
      sendJson(res, { ok: false, code: "invalid", error: "Choose discord or slack." }, 400);
      return;
    }
    sendJson(res, view(await saveHook(id, who.userId, channel, undefined), id));
  }),
);

chatAlertsRouter.post(
  "/api/chat-alerts/:channel/test",
  asyncHandler(async (req, res) => {
    const who = await owner(req, res);
    if (!who) return;
    const { id } = who;
    const channel = asChannel(req.params.channel);
    if (!channel) {
      sendJson(res, { ok: false, code: "invalid", error: "Choose discord or slack." }, 400);
      return;
    }
    const url = ledgerOf(await loadState(), id).chat?.[channel];
    if (!url) {
      sendJson(res, { ok: false, code: "not_set", error: `Save a ${NAME[channel]} webhook link first.` }, 400);
      return;
    }
    const result = await postChat(channel, url, "test message", [
      "Chat alerts are working. You'll hear here when credit runs low or out, or when a preview fails.",
    ]);
    if (!result.ok) {
      sendJson(
        res,
        {
          ok: false,
          code: "send_failed",
          error:
            result.status === 404 || result.status === 401 || result.status === 403
              ? `${NAME[channel]} refused the message (${result.status}). The webhook may have been deleted: make a new one and save it again.`
              : `Couldn't reach ${NAME[channel]}${result.status ? ` (${result.status})` : ""}. Try again in a minute.`,
        },
        502,
      );
      return;
    }
    sendJson(res, { ok: true, sent: true });
  }),
);

import { randomUUID } from "node:crypto";
import express, { Router, type Request } from "express";
import { cleanEmail, isPaused, unsubscribeTokenFits } from "@/lib/accounts";
import { originMatchesHost } from "@/lib/admin";
import { addAnnouncement, AUDIENCES, audienceOf, changeAnnouncement, checkText, emailBlock, loadAnnouncements, type AudienceId } from "@/lib/announcements";
import { createLimiter } from "@/lib/contact";
import { mailSettings } from "@/lib/mailer";
import { exclusive, loadState, saveState, type State } from "@/lib/store";
import { emailAnnouncement, startAnnouncer } from "../lib/announcer";
import { addDevice, asDevice, devicesByPerson, pushPublicKey, removeDevice } from "../lib/push";
import { asyncHandler, sendJson } from "../lib/respond";
import { requireAdmin } from "../middleware/require-admin";
import { currentUser } from "./auth";

/**
 * Announcements to Mayfly's own users, and how each of them chooses what they get.
 * Admin:
 *   GET  /api/admin/announcements              what can be sent, who each choice reaches, and what was sent before
 *   POST /api/admin/announcements              { title, body, button?, audience, people?, email, push, unconfirmed, newOnly, expect }
 *                                              sends it. `newOnly` leaves out people already emailed one. `expect` is the number of people the admin was shown
 *   POST /api/admin/announcements/test         { title, body, button?, to } one email to one address, to see how it looks
 *   POST /api/admin/announcements/:id/stop     stops one that is being sent
 *   POST /api/admin/announcements/:id/resume   carries on with the people still to come
 * Signed-in people:
 *   GET  /api/account/notifications            { email, pushKey }
 *   PUT  /api/account/notifications            { email: boolean }
 *   POST /api/account/push                     this device's subscription, from the browser
 *   POST /api/account/push/off                 { endpoint }
 * From an email, signed in or not:
 *   POST /api/unsubscribe                      ?u=…&t=… (mail apps' own button), or { u, t, on? } from /unsubscribe
 */
export const announcementsRouter = Router();

const json = express.json({ limit: "64kb" });
const testsPerHour = createLimiter(20, 60 * 60 * 1000);
const unsubscribesPerAddress = createLimiter(30, 60 * 60 * 1000);
const devicesPerAddress = createLimiter(30, 60 * 60 * 1000);

const fromThisSite = (req: Request) => originMatchesHost((name) => req.get(name) ?? null);
const bodyOf = (req: Request) => (req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {});

/** How many people each way would reach. Someone reached both ways is one person. */
function reachOf(state: State, devices: Map<string, number>, audience: AudienceId, options: { people?: string[]; unconfirmed: boolean; newOnly: boolean; email: boolean; push: boolean }) {
  const users = audienceOf(state, audience, options.people).filter((user) => !options.newOnly || !user.announcedAt);
  const reached = users.filter((user) => (options.email && !emailBlock(user, options.unconfirmed)) || (options.push && devices.has(user.id)));
  return { users, reached };
}

announcementsRouter.get(
  "/api/admin/announcements",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const [state, devices, list] = await Promise.all([loadState(), devicesByPerson(), loadAnnouncements()]);
    const mail = mailSettings();
    sendJson(res, {
      ok: true,
      mail: mail.ok ? { ready: true } : { ready: false, problem: mail.problem },
      audiences: AUDIENCES,
      // Who each audience holds, and how each person can be reached. The page counts from this as choices change.
      people: (state.users ?? [])
        .filter((user) => !isPaused(state.users, user.id))
        .map((user) => ({
          id: user.id,
          name: user.name,
          ...(user.email ? { email: user.email } : {}),
          block: emailBlock(user, false),
          push: devices.has(user.id),
          ...(user.announcedAt ? { announcedAt: user.announcedAt } : {}),
          in: AUDIENCES.filter((item) => item.id !== "chosen" && audienceOf(state, item.id).some((one) => one.id === user.id)).map((item) => item.id),
        })),
      sent: list.slice(0, 30).map(({ queue, ...item }) => ({ ...item, left: queue.length })),
    });
  }),
);

announcementsRouter.post(
  "/api/admin/announcements",
  requireAdmin,
  json,
  asyncHandler(async (req, res) => {
    const body = bodyOf(req);
    const text = checkText(body);
    if (!text.ok) {
      sendJson(res, { ok: false, code: "invalid", field: text.field, error: text.error }, 400);
      return;
    }
    const fail = (error: string, status = 400) => sendJson(res, { ok: false, code: "invalid", error }, status);
    const audience = AUDIENCES.find((item) => item.id === body.audience)?.id;
    if (!audience) return fail("Pick who it goes to.");
    const channels = { email: body.email === true, push: body.push === true };
    if (!channels.email && !channels.push) return fail("Pick email, notification or both.");
    const mail = mailSettings();
    if (channels.email && !mail.ok) return fail(mail.problem, 409);
    if ((await loadAnnouncements()).some((item) => item.status === "sending")) return fail("Another announcement is still being sent. Wait for it to finish, or stop it.", 409);
    const unconfirmed = body.unconfirmed === true;
    const people = Array.isArray(body.people) ? body.people.filter((id): id is string => typeof id === "string") : [];
    const [state, devices] = await Promise.all([loadState(), devicesByPerson()]);
    const { reached } = reachOf(state, devices, audience, { people, unconfirmed, newOnly: body.newOnly === true, ...channels });
    if (!reached.length) return fail("This wouldn't reach anyone. Pick other people or another way to send it.");
    if (body.expect !== reached.length) {
      sendJson(res, { ok: false, code: "changed", people: reached.length, error: `This now reaches ${reached.length} ${reached.length === 1 ? "person" : "people"}. Check and send again.` }, 409);
      return;
    }
    const id = randomUUID();
    await addAnnouncement({
      ...text.value,
      id,
      createdAt: new Date().toISOString(),
      audience,
      channels,
      unconfirmed,
      status: "sending",
      total: reached.length,
      queue: reached.map((user) => user.id),
      emailed: 0,
      notified: 0,
      failed: [],
      failures: 0,
      skipped: 0,
    });
    console.log(`[announcements] the admin is sending ${id} to ${reached.length} people`);
    startAnnouncer();
    sendJson(res, { ok: true, id }, 201);
  }),
);

announcementsRouter.post(
  "/api/admin/announcements/test",
  requireAdmin,
  json,
  asyncHandler(async (req, res) => {
    const text = checkText(req.body);
    if (!text.ok) {
      sendJson(res, { ok: false, code: "invalid", field: text.field, error: text.error }, 400);
      return;
    }
    const to = cleanEmail(bodyOf(req).to);
    if (!to) {
      sendJson(res, { ok: false, code: "invalid", field: "to", error: "Enter the email address to send the test to." }, 400);
      return;
    }
    if (!testsPerHour("all")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "That's 20 tests in an hour. Try again later." }, 429);
      return;
    }
    try {
      // The link in a test belongs to nobody, so pressing it changes nothing.
      await emailAnnouncement({ ...text.value, title: `[Test] ${text.value.title}` }, { id: "test", name: "Asha", email: to });
      sendJson(res, { ok: true });
    } catch (error) {
      sendJson(res, { ok: false, code: "mail", error: error instanceof Error ? error.message : "The test wasn't sent." }, 502);
    }
  }),
);

announcementsRouter.post(
  "/api/admin/announcements/:id/:action",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id, action } = req.params as { id: string; action: string };
    const done =
      action === "stop"
        ? await changeAnnouncement(id, (item) => {
            if (item.status !== "sending" && item.status !== "held") return false;
            item.status = "stopped";
            item.finishedAt = new Date().toISOString();
            return true;
          })
        : action === "resume"
          ? await changeAnnouncement(id, (item) => {
              if ((item.status !== "held" && item.status !== "stopped") || !item.queue.length) return false;
              item.status = "sending";
              delete item.problem;
              delete item.finishedAt;
              return true;
            })
          : null;
    if (!done) {
      sendJson(res, { ok: false, code: "not_found", error: "That announcement has already finished." }, 409);
      return;
    }
    if (action === "resume") startAnnouncer();
    sendJson(res, { ok: true });
  }),
);

// ---------- What each person gets ----------

/** Every signed-in choice starts the same way. Answers itself when there's nobody, or the request came from another site. */
async function person(req: Request, res: Parameters<typeof sendJson>[0]) {
  const user = await currentUser(req);
  if (!user) {
    sendJson(res, { ok: false, code: "signed_out", error: "Sign in first." }, 401);
    return null;
  }
  if (req.method !== "GET" && !fromThisSite(req)) {
    sendJson(res, { ok: false, code: "forbidden", error: "Origin does not match this host." }, 403);
    return null;
  }
  return user;
}

const setEmailOptOut = (userId: string, out: boolean) =>
  exclusive(async () => {
    const state = await loadState();
    const user = state.users?.find((item) => item.id === userId);
    if (!user) return false;
    if (Boolean(user.emailOptOut) === out) return true;
    if (out) user.emailOptOut = true;
    else delete user.emailOptOut;
    await saveState(state);
    return true;
  });

announcementsRouter.get(
  "/api/account/notifications",
  asyncHandler(async (req, res) => {
    const user = await person(req, res);
    if (user) sendJson(res, { ok: true, email: !user.emailOptOut, address: user.email ?? null, pushKey: await pushPublicKey() });
  }),
);

announcementsRouter.put(
  "/api/account/notifications",
  json,
  asyncHandler(async (req, res) => {
    const user = await person(req, res);
    if (!user) return;
    const on = bodyOf(req).email;
    if (typeof on !== "boolean") {
      sendJson(res, { ok: false, code: "invalid", error: "Send { email: true } or { email: false }." }, 400);
      return;
    }
    await setEmailOptOut(user.id, !on);
    sendJson(res, { ok: true, email: on });
  }),
);

announcementsRouter.post(
  "/api/account/push",
  json,
  asyncHandler(async (req, res) => {
    const user = await person(req, res);
    if (!user) return;
    const device = asDevice(user.id, { ...bodyOf(req), addedAt: undefined });
    if (!device) {
      sendJson(res, { ok: false, code: "invalid", error: "This browser's notifications don't work with Mayfly." }, 400);
      return;
    }
    if (!devicesPerAddress(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Try again later." }, 429);
      return;
    }
    await addDevice(device);
    sendJson(res, { ok: true });
  }),
);

announcementsRouter.post(
  "/api/account/push/off",
  json,
  asyncHandler(async (req, res) => {
    const user = await person(req, res);
    if (!user) return;
    const endpoint = bodyOf(req).endpoint;
    if (typeof endpoint === "string") await removeDevice(endpoint, user.id);
    sendJson(res, { ok: true });
  }),
);

announcementsRouter.post(
  "/api/unsubscribe",
  json,
  asyncHandler(async (req, res) => {
    const body = bodyOf(req);
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    const userId = text(body.u) || text(req.query.u);
    const token = text(body.t) || text(req.query.t);
    if (!unsubscribesPerAddress(req.ip ?? "unknown")) {
      sendJson(res, { ok: false, code: "rate_limited", error: "Too many tries just now. Try again later." }, 429);
      return;
    }
    if (!/^[\w-]{1,64}$/.test(userId) || !unsubscribeTokenFits(userId, token) || !(await setEmailOptOut(userId, body.on !== true))) {
      sendJson(res, { ok: false, code: "invalid", error: "This link doesn't work any more. Sign in and turn the emails off in your account, or write to us." }, 400);
      return;
    }
    sendJson(res, { ok: true, on: body.on === true });
  }),
);

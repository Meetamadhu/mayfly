import { isPaused, unsubscribeToken, type User } from "@/lib/accounts";
import { announcementEmail, announcementNotice, changeAnnouncement, emailBlock, loadAnnouncements, noteFailure, type Announcement, type AnnouncementText } from "@/lib/announcements";
import { getConfig } from "@/lib/config";
import { mailSettings, sendMail } from "@/lib/mailer";
import { exclusive, loadState, saveState } from "@/lib/store";
import { notify } from "./push";

/**
 * Sends announcements, one person at a time, slowly enough for an ordinary mail service. Each person is taken off the
 * list before they are written to, so a restart in the middle can miss one person but never write to anyone twice.
 * After a few failures in a row it stops by itself and says why: usually the mail service's daily limit is used up, and
 * trying everyone else would only fail too. Those few go back on the list, for when the admin carries on.
 */
const HOLD_AFTER = 5;

function pauseMs() {
  const perMinute = Number(process.env.ANNOUNCE_PER_MINUTE);
  return 60_000 / (Number.isFinite(perMinute) && perMinute >= 1 && perMinute <= 6000 ? perMinute : 30);
}

const running = globalThis as unknown as { __mayflyAnnouncer?: Promise<void> | null };

const baseUrl = () => getConfig().previewBaseUrl.replace(/\/$/, "");

export async function emailAnnouncement(text: AnnouncementText, to: { id: string; name: string; email: string }) {
  const mail = mailSettings();
  if (!mail.ok) throw new Error(mail.problem);
  const query = `u=${encodeURIComponent(to.id)}&t=${unsubscribeToken(to.id) ?? ""}`;
  await sendMail(mail.settings.target, {
    from: mail.settings.from,
    to: [to.email],
    ...announcementEmail(text, to, { baseUrl: baseUrl(), unsubscribe: `${baseUrl()}/unsubscribe?${query}` }),
    // Gmail and others show their own Unsubscribe button for these, and expect them on mail to many people.
    headers: { "List-Unsubscribe": `<${baseUrl()}/api/unsubscribe?${query}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });
}

/** Writes to one person in each way asked for that can reach them. */
async function sendTo(item: Announcement, user: User): Promise<{ emailed: boolean; notified: boolean; error?: string }> {
  let emailed = false;
  let error: string | undefined;
  if (item.channels.email && !emailBlock(user, item.unconfirmed)) {
    try {
      await emailAnnouncement(item, { id: user.id, name: user.name, email: user.email! });
      emailed = true;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
  }
  let notified = false;
  // Not when the email failed: this person may be put back on the list, and would then be notified twice.
  if (item.channels.push && !error) {
    const result = await notify(user.id, announcementNotice(item, user));
    notified = result.sent > 0;
    // Someone who got the email has been reached.
    if (!emailed) error = result.error;
  }
  return { emailed, notified, ...(error ? { error } : {}) };
}

/** So a later one can leave out people who already got an announcement. */
const noteAnnounced = (userId: string) =>
  exclusive(async () => {
    const state = await loadState();
    const user = state.users?.find((item) => item.id === userId);
    if (!user) return;
    user.announcedAt = new Date().toISOString();
    await saveState(state);
  });

async function send(id: string) {
  let streak: { id: string; name: string }[] = [];
  for (;;) {
    const userId = await changeAnnouncement(id, (item) => {
      if (item.status !== "sending") return null;
      const next = item.queue.shift();
      if (next) return next;
      item.status = "done";
      item.finishedAt = new Date().toISOString();
      return null;
    });
    if (!userId) return;
    const [item, state] = [(await loadAnnouncements()).find((one) => one.id === id), await loadState()];
    if (!item) return;
    // People unsubscribe, leave or are paused while a long list is being worked through.
    const user = state.users?.find((one) => one.id === userId);
    const result = user && !isPaused(state.users, userId) ? await sendTo(item, user) : { emailed: false, notified: false };
    if (result.emailed) await noteAnnounced(userId);
    if (result.error && user) streak.push({ id: userId, name: user.name });
    else if (result.emailed || result.notified) streak = [];
    const held = await changeAnnouncement(id, (one) => {
      if (result.emailed) one.emailed += 1;
      if (result.notified) one.notified += 1;
      if (result.error && user) noteFailure(one, user.name, result.error);
      else if (!result.emailed && !result.notified) one.skipped += 1;
      if (streak.length < HOLD_AFTER || one.status !== "sending") return false;
      one.status = "held";
      one.problem = result.error;
      one.queue = [...streak.map((person) => person.id), ...one.queue];
      one.failures -= streak.length;
      one.failed = one.failed.slice(0, Math.max(0, one.failed.length - streak.length));
      return true;
    });
    if (held) return;
    await new Promise((resolve) => setTimeout(resolve, pauseMs()).unref());
  }
}

/** Starts on whatever is waiting to be sent; also after a restart. Does nothing when it is already at work. */
export function startAnnouncer() {
  running.__mayflyAnnouncer ??= (async () => {
    let failed = false;
    try {
      for (;;) {
        const next = (await loadAnnouncements()).findLast((item) => item.status === "sending");
        if (!next) return;
        await send(next.id);
      }
    } catch (error) {
      failed = true;
      console.error("Announcements stopped", error instanceof Error ? error.message : error);
    } finally {
      running.__mayflyAnnouncer = null;
    }
    // One added in the last moment, while this was finishing.
    if (!failed && (await loadAnnouncements()).some((item) => item.status === "sending")) startAnnouncer();
  })();
}

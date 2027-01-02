import type { Response } from "express";
import { confirmCookie, CONFIRM_SECONDS, emailCodeKey, issueConfirmToken, safeNext, userCookie, type User } from "@/lib/accounts";
import { sendAlert } from "@/lib/alerts";
import { createLimiter } from "@/lib/contact";
import { codeEmail, codeWaits, newEmailCode } from "@/lib/email-code";
import { mailSettings, sendMail } from "@/lib/mailer";
import { exclusive, loadState, saveState } from "@/lib/store";

/**
 * Confirming an email address with a 6-digit code. Only while this server can send email: without that, nobody is asked
 * and nobody is held up.
 *  - New accounts made with a password (User.confirmFirst) can't sign in until they type it.
 *  - Password accounts from before codes existed sign in as always. They are asked once, and need it for live chat.
 */
export const canConfirm = () => mailSettings().ok && emailCodeKey() !== null;

/** True while nobody has shown this address is theirs, and a code could settle it. */
export const unconfirmed = (user: User) => Boolean(user.email && user.emailUnverified) && canConfirm();
export const mustConfirm = (user: User) => Boolean(user.confirmFirst) && unconfirmed(user);

export const confirmPage = (next: string) => `/signin/confirm?next=${encodeURIComponent(safeNext(next))}`;

// To one address: 3 in 10 minutes and 10 a day, which also keeps guessing hopeless (five tries a code). From this server:
// 300 an hour, so a flood of sign-ups can't become a flood of email.
const perAddress = createLimiter(3, 10 * 60 * 1000);
const perAddressDaily = createLimiter(10, 24 * 60 * 60 * 1000);
const overall = createLimiter(300, 60 * 60 * 1000);

export type CodeSent = { ok: true } | { ok: false; code: "rate_limited" | "send_failed" | "off" | "gone"; error: string };

/** Emails a new code, which replaces any earlier one. Never throws. */
export async function sendEmailCode(userId: string): Promise<CodeSent> {
  const mail = mailSettings();
  const key = emailCodeKey();
  if (!mail.ok || !key) return { ok: false, code: "off", error: "Email isn't set up on this server." };
  const waiting = (await loadState()).users?.find((user) => user.id === userId);
  if (!waiting?.email || !waiting.emailUnverified) return { ok: false, code: "gone", error: "There's no email to confirm any more." };
  if (!perAddress(waiting.email) || !perAddressDaily(waiting.email) || !overall("all")) {
    return { ok: false, code: "rate_limited", error: "We've sent several codes already. Check your spam folder, or try again in 10 minutes." };
  }
  const made = await exclusive(async () => {
    const state = await loadState();
    const user = state.users?.find((item) => item.id === userId);
    if (!user?.email || !user.emailUnverified) return null;
    const { code, saved } = newEmailCode(key, { id: user.id, email: user.email });
    user.emailCode = saved;
    await saveState(state);
    return { code, hash: saved.hash, email: user.email };
  });
  if (!made) return { ok: false, code: "gone", error: "There's no email to confirm any more." };
  try {
    await sendMail(mail.settings.target, { from: mail.settings.from, to: [made.email], ...codeEmail(made.code) });
    return { ok: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("Confirmation code email failed", reason);
    // New clients can't get in without it, so the admin should hear about it before they do.
    void sendAlert("email-code", "a sign-up code couldn't be emailed", [reason, "New clients need this code to sign in. If it keeps happening, check the mail service."]);
    // A code nobody received isn't one that "waits".
    await exclusive(async () => {
      const state = await loadState();
      const user = state.users?.find((item) => item.id === userId);
      if (user?.emailCode?.hash !== made.hash) return;
      delete user.emailCode;
      await saveState(state);
    });
    return { ok: false, code: "send_failed", error: "The code couldn't be emailed. Check the address, or try again in a few minutes." };
  }
}

/**
 * Stops a sign-in or sign-up half-way, to ask for the code. Nothing that signs in is set. Sends a code unless one is
 * already waiting. Returns where to go, or null when sign-in isn't set up on this server.
 */
export async function askForCode(res: Response, user: User, next: string): Promise<string | null> {
  const token = issueConfirmToken(user.id);
  if (!token) return null;
  if (!codeWaits(user.emailCode)) await sendEmailCode(user.id);
  res.append("Set-Cookie", confirmCookie(token, CONFIRM_SECONDS));
  // No older sign-in for someone else lingers in this browser meanwhile.
  res.append("Set-Cookie", userCookie("", 0));
  return confirmPage(next);
}

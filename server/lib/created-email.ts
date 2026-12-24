import { getConfig } from "@/lib/config";
import { createLimiter } from "@/lib/contact";
import { createdEmail } from "@/lib/created-email";
import { mailSettings, sendMail } from "@/lib/mailer";

// A flood of sign-ups can't become a flood of email from this server's address.
const perHour = createLimiter(200, 60 * 60 * 1000);

/**
 * Emails the confirmation for a new account, when email is set up. It never holds up or fails the sign-up: a mail
 * server that's down only leaves a line in the log. Returns whether an email is on its way.
 */
export function sendCreatedEmail(input: { email?: string; name?: string; invited?: boolean }) {
  const mail = mailSettings();
  if (!mail.ok || !input.email || !perHour("all")) return false;
  const message = createdEmail({ ...input, email: input.email, baseUrl: getConfig().previewBaseUrl.replace(/\/$/, "") });
  sendMail(mail.settings.target, { from: mail.settings.from, to: [input.email], ...message }).catch((error: unknown) => {
    console.error("Account confirmation email failed", error instanceof Error ? error.message : error);
  });
  return true;
}

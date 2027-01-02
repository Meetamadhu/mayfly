import type { User } from "@/lib/accounts";
import { getConfig } from "@/lib/config";
import { mailSettings, sendMail } from "@/lib/mailer";
import { repoAnswerEmail, type RepoAnswer } from "@/lib/repo-answer-email";
import type { RepoRequest } from "@/lib/repo-requests";

/** What the admin is told about the email: who got it, or why nobody did. */
export type AnswerMail = { emailed: string[]; mailProblem?: string };

/**
 * Emails whoever asked for the repository, and the account's owner when that is someone else. An address nobody has
 * confirmed isn't written to. The answer itself is already saved, so this never throws.
 */
export async function emailRepoAnswer(users: User[] | undefined, request: RepoRequest, answer: RepoAnswer): Promise<AnswerMail> {
  const mail = mailSettings();
  if (!mail.ok) return { emailed: [], mailProblem: mail.problem };
  const people = [...new Set([request.requestedBy, request.accountId])].flatMap((id) => users?.find((user) => user.id === id) ?? []);
  const reachable = people.filter((user) => user.email && !user.emailUnverified);
  if (!reachable.length) return { emailed: [], mailProblem: people.some((user) => user.email) ? "They haven't confirmed their email address yet." : "There's no email address on the account." };
  const baseUrl = getConfig().previewBaseUrl.replace(/\/$/, "");
  const emailed: string[] = [];
  let mailProblem: string | undefined;
  for (const user of reachable) {
    try {
      await sendMail(mail.settings.target, { from: mail.settings.from, to: [user.email!], ...repoAnswerEmail(answer, user, baseUrl) });
      emailed.push(user.name);
    } catch (error) {
      mailProblem = error instanceof Error ? error.message : String(error);
      console.error("Repository answer email failed", mailProblem);
    }
  }
  return { emailed, ...(mailProblem ? { mailProblem } : {}) };
}

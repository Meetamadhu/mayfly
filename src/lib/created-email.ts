/** The confirmation emailed when a Mayfly account is made. Words only; server/lib/created-email.ts sends it. */
import { PLANS } from "@/lib/plans";

export interface CreatedEmailInput {
  email: string;
  /**
   * Only for an email the person has proved is theirs (Google, GitHub, an email link). Anyone can type any name and
   * address on Sign up, so a typed name is left out: the form can't be used to send strangers words of its own.
   */
  name?: string;
  /** Joined by an invite, so there's no plan of their own. */
  invited?: boolean;
  /** This Mayfly's address, without a slash at the end. */
  baseUrl: string;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function createdEmail({ email, name, invited, baseUrl }: CreatedEmailInput) {
  const first = name?.trim().split(/\s+/)[0]?.slice(0, 40);
  const hello = first ? `Hi ${first},` : "Hello,";
  const about = invited
    ? "You've joined a team on Mayfly. Sign in to see the team's pull request previews."
    : `You're on the Sandbox plan: free for one project, with ${PLANS.sandbox.freeHours} awake hours a month and no card needed. To get your first preview, sign in and connect a GitHub repository.`;
  const signIn = `${baseUrl}/signin`;
  const contact = `${baseUrl}/contact`;
  const text = [
    hello,
    `Welcome to Mayfly. Your account has been created for ${email}.`,
    about,
    `Sign in: ${signIn}`,
    `Didn't create this account? Tell us and we'll remove it: ${contact}`,
    "The Mayfly team",
  ].join("\n\n");
  const p = (inner: string, extra = "") => `<p style="margin:0 0 16px;${extra}">${inner}</p>`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">Welcome to Mayfly</h1>
${p(escapeHtml(hello))}
${p(`Your account has been created for <strong>${escapeHtml(email)}</strong>.`)}
${p(escapeHtml(about))}
<p style="margin:24px 0"><a href="${escapeHtml(signIn)}" style="display:inline-block;padding:12px 22px;background:#3ddbb0;color:#0b1322;font-weight:bold;text-decoration:none;border-radius:8px">Sign in to Mayfly</a></p>
${p(`Didn't create this account? <a href="${escapeHtml(contact)}" style="color:#0e5f52">Tell us</a> and we'll remove it.`, "margin-bottom:0;font-size:14px;color:#5b6b80")}
</div></body></html>`;
  return { subject: "Your Mayfly account has been created", text, html };
}

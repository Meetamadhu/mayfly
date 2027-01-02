import type { JobApplication } from "./site-content";

/** The email that tells an applicant they weren't chosen, sent only when the person deciding asks for that. */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function rejectionEmail(application: Pick<JobApplication, "name" | "jobTitle">, reason: string, replyTo?: string) {
  const first = application.name.trim().split(/\s+/)[0] ?? "";
  const parts = [
    first ? `Hi ${first},` : "Hello,",
    `Thank you for applying for ${application.jobTitle} at Mayfly, and for the time you put into it.`,
    "We've decided not to take your application further this time.",
    // The admin's own words, in their own paragraphs.
    ...reason.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean),
    "We know that isn't the news you hoped for. You're welcome to apply again when another role fits.",
    "The Mayfly team",
  ];
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">About your application</h1>
${parts.map((part) => `<p style="margin:0 0 16px;overflow-wrap:anywhere">${escapeHtml(part).replace(/\n/g, "<br>")}</p>`).join("\n")}
</div></body></html>`;
  return { subject: `Your application for ${application.jobTitle} at Mayfly`, text: parts.join("\n\n"), html, ...(replyTo ? { replyTo } : {}) };
}

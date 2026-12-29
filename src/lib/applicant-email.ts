import type { JobApplication } from "./site-content";

/**
 * The confirmation a job seeker gets when their application arrives. Anyone can type someone else's address into the
 * form, so the email repeats nothing they wrote except a first name made only of letters: it can't carry a link or a
 * message to a stranger. It promises only that the application was received and will be read.
 */

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function applicantEmail(application: Pick<JobApplication, "name" | "jobTitle" | "resume">, replyTo?: string) {
  const first = application.name.trim().split(/\s+/)[0] ?? "";
  const hello = /^[\p{L}\p{M}'’-]{1,40}$/u.test(first) ? `Hi ${first},` : "Hello,";
  const received = `Thank you for applying for ${application.jobTitle} at Mayfly. We've received your application${application.resume ? " and your resume" : ""}.`;
  const next = `Our hiring team will read it and reply by email.${replyTo ? " To add or correct something, reply to this email." : ""}`;
  const ignore = "Didn't apply? Someone may have typed your address by mistake, and you can ignore this email.";
  const text = [hello, received, next, "The Mayfly team", ignore].join("\n\n");
  const p = (inner: string, extra = "") => `<p style="margin:0 0 16px;${extra}">${escapeHtml(inner)}</p>`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">We've received your application</h1>
${p(hello)}
${p(received)}
${p(next)}
${p("The Mayfly team")}
${p(ignore, "margin-bottom:0;font-size:14px;color:#5b6b80")}
</div></body></html>`;
  return { subject: `We've received your application: ${application.jobTitle}`, text, html, ...(replyTo ? { replyTo } : {}) };
}

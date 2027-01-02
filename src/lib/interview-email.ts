import type { Interview, JobApplication } from "./site-content";

/** The email that tells an applicant about an interview, sent only when the person arranging it asks for that. */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "Tuesday, 5 January 2027 at 3:30 pm (India time)". The office is in India, and so are the jobs. */
export function interviewTime(iso: string) {
  const at = new Date(iso);
  const day = at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).replace("AM", "am").replace("PM", "pm");
  return `${day} at ${time} (India time)`;
}

export function interviewEmail(application: Pick<JobApplication, "name" | "jobTitle">, interview: Interview, change: "new" | "cancelled", replyTo?: string) {
  const first = application.name.trim().split(/\s+/)[0] ?? "";
  const hello = first ? `Hi ${first},` : "Hello,";
  const when = interviewTime(interview.at);
  const reply = replyTo ? "reply to this email" : "contact us";
  const intro =
    change === "new"
      ? `We'd like to talk to you about your application for ${application.jobTitle} at Mayfly.`
      : `Your interview for ${application.jobTitle} at Mayfly on ${when} won't go ahead as planned. We're sorry for the change, and will write to you about what happens next.`;
  const facts: [string, string][] =
    change === "new"
      ? [["Interview", interview.round], ["When", when], ...(interview.with ? ([["With", interview.with]] as [string, string][]) : []), ...(interview.where ? ([["Where", interview.where]] as [string, string][]) : [])]
      : [];
  const outro = change === "new" ? `If this time doesn't suit you, ${reply} and we'll find another.` : `Questions? Just ${reply}.`;
  const text = [hello, intro, ...(facts.length ? [facts.map(([label, value]) => `${label}: ${value}`).join("\n")] : []), outro, "The Mayfly team"].join("\n\n");
  const p = (inner: string) => `<p style="margin:0 0 16px">${inner}</p>`;
  const link = (value: string) => (/^https:\/\/\S+$/.test(value) ? `<a href="${escapeHtml(value)}" style="color:#0e5f52">${escapeHtml(value)}</a>` : escapeHtml(value));
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${change === "new" ? "Your interview with Mayfly" : "Your interview is cancelled"}</h1>
${p(escapeHtml(hello))}
${p(escapeHtml(intro))}
${facts.length ? `<table role="presentation" style="margin:0 0 16px;border-collapse:collapse">${facts.map(([label, value]) => `<tr><td style="padding:4px 16px 4px 0;color:#5b6b80;vertical-align:top">${label}</td><td style="padding:4px 0;font-weight:bold">${link(value)}</td></tr>`).join("")}</table>` : ""}
${p(escapeHtml(outro))}
<p style="margin:0">The Mayfly team</p>
</div></body></html>`;
  return { subject: `${change === "new" ? "Interview" : "Interview cancelled"}: ${application.jobTitle} at Mayfly`, text, html, ...(replyTo ? { replyTo } : {}) };
}

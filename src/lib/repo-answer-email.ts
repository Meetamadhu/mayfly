/** The email that tells a client whether the repository they asked for was connected. Words only. */

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type RepoAnswer = {
  repository: string;
  approved: boolean;
  /** False when Mayfly can't build it yet, so nobody waits for a preview that won't come. */
  building: boolean;
  /** Why it was declined, in the admin's words. */
  reason?: string;
};

export function repoAnswerEmail(answer: RepoAnswer, to: { name: string }, baseUrl: string) {
  const first = to.name.trim().split(/\s+/)[0]?.slice(0, 40);
  const lines = answer.approved
    ? [
        `${answer.repository} is now connected to your Mayfly account.`,
        answer.building
          ? "Open a pull request and its preview starts by itself. The link appears in the pull request."
          : "We're finishing the set-up on our side. Once that's done, each new pull request gets a preview.",
      ]
    : [
        `We couldn't connect ${answer.repository} to your Mayfly account this time.`,
        ...(answer.reason ? [`Reason: ${answer.reason}`] : []),
        "You can ask again from your Repositories page. If this doesn't look right, write to us and we'll help.",
      ];
  const button = { text: "Open your repositories", href: `${baseUrl}/repositories` };
  const contact = `${baseUrl}/contact`;
  const hello = first ? `Hi ${first},` : "Hello,";
  const title = answer.approved ? "Your repository is connected" : "About your repository request";
  const p = (inner: string, extra = "") => `<p style="margin:0 0 16px;${extra}">${inner}</p>`;
  return {
    subject: answer.approved ? `${answer.repository} is connected to Mayfly` : `Your request for ${answer.repository}`,
    text: [hello, ...lines, `${button.text}: ${button.href}`, `Questions? ${contact}`, "The Mayfly team"].join("\n\n"),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${title}</h1>
${p(escapeHtml(hello))}
${lines.map((line) => p(escapeHtml(line), "overflow-wrap:anywhere")).join("\n")}
<p style="margin:24px 0"><a href="${escapeHtml(button.href)}" style="display:inline-block;padding:12px 22px;background:#3ddbb0;color:#0b1322;font-weight:bold;text-decoration:none;border-radius:8px">${button.text}</a></p>
${p(`Questions? <a href="${escapeHtml(contact)}" style="color:#0e5f52">Write to us</a>.`, "margin-bottom:0;font-size:14px;color:#5b6b80")}
</div></body></html>`,
  };
}

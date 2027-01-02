import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * The 6-digit code that shows an email address belongs to the person who signed up with it. It works for 15 minutes and
 * five tries; then a new one has to be sent. Words and sums only; server/lib/confirm-email.ts sends and saves them.
 */
export type EmailCode = { hash: string; expiresAt: string; tries: number };

export const CODE_MINUTES = 15;
export const MAX_CODE_TRIES = 5;

const CODE = /^\d{6}$/;

/** The address is part of it, so a code for an old address does nothing for a new one. */
function hashOf(key: Buffer, userId: string, email: string, code: string) {
  return createHmac("sha256", key).update(`${userId}\n${email}\n${code}`).digest("hex");
}

export function newEmailCode(key: Buffer, user: { id: string; email: string }, nowMs = Date.now()): { code: string; saved: EmailCode } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  return { code, saved: { hash: hashOf(key, user.id, user.email, code), expiresAt: new Date(nowMs + CODE_MINUTES * 60_000).toISOString(), tries: 0 } };
}

export function asEmailCode(value: unknown): EmailCode | undefined {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Record<string, unknown>;
  if (typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash)) return undefined;
  if (typeof r.expiresAt !== "string" || !Number.isFinite(Date.parse(r.expiresAt))) return undefined;
  const tries = typeof r.tries === "number" && Number.isInteger(r.tries) && r.tries >= 0 ? r.tries : MAX_CODE_TRIES;
  return { hash: r.hash, expiresAt: r.expiresAt, tries };
}

/** Whether a code that was sent can still be typed. */
export function codeWaits(saved: EmailCode | undefined, nowMs = Date.now()): saved is EmailCode {
  return Boolean(saved && saved.tries < MAX_CODE_TRIES && Date.parse(saved.expiresAt) > nowMs);
}

/** "123 456" and "123-456" are read as 123456, since mail apps and people write them that way. */
export function cleanCode(value: unknown) {
  const code = typeof value === "string" ? value.replace(/[\s-]/g, "") : "";
  return CODE.test(code) ? code : null;
}

export function codeFits(key: Buffer, user: { id: string; email: string }, saved: EmailCode, code: string) {
  const expected = Buffer.from(saved.hash);
  const given = Buffer.from(hashOf(key, user.id, user.email, code));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Repeats nothing typed on the form: anyone can type a stranger's address there. */
export function codeEmail(code: string) {
  const use = `Type it on the Mayfly page that asked for it. It works for ${CODE_MINUTES} minutes.`;
  const care = "Mayfly will never ask you for this code by phone, chat or email.";
  const ignore = "Didn't sign up? Someone may have typed your address by mistake. Ignore this email: without the code, they can't use it.";
  const p = (inner: string, extra = "") => `<p style="margin:0 0 16px;${extra}">${inner}</p>`;
  return {
    subject: `${code} is your Mayfly code`,
    text: [`Your Mayfly code is ${code}`, use, care, ignore].join("\n\n"),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #3ddbb0;border-radius:12px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">Confirm your email</h1>
${p("Your Mayfly code is:")}
<p style="margin:0 0 20px;padding:14px;background:#eefbf7;border-radius:8px;font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center">${code}</p>
${p(use)}
${p(care)}
${p(ignore, "margin-bottom:0;font-size:14px;color:#5b6b80")}
</div></body></html>`,
  };
}

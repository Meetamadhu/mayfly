import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Two-step sign-in for the admin: a time-based one-time code (TOTP, RFC 6238: SHA-1, 6 digits, 30-second steps) from
 * an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password. With it on, the admin
 * token alone no longer signs a browser in.
 */
export type AdminTwoStep = {
  /**
   * The secret shared with the authenticator app: sealed with MAYFLY_SECRETS_KEY ("v1.…", see sealSecret) when the
   * server has that key, else base32 as older versions saved it. Read it with openSecret.
   */
  secret: string;
  enabledAt: string;
  /** The last time step a code was accepted for, so a code can't be used twice. */
  lastStep?: number;
};

/** A secret made in setup, waiting for its first code. */
export type AdminTwoStepPending = { secret: string; at: string };

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
/** How long a setup secret waits for its first code. */
export const PENDING_MS = 15 * 60 * 1000;

export function base32Encode(bytes: Buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string) {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error("Not base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret, base32. */
export function newSecret() {
  return base32Encode(randomBytes(20));
}

/** Read at runtime, so a key added to the server's settings works after a restart. */
function secretsKey() {
  const raw = (process.env["MAYFLY_SECRETS_KEY"] ?? "").trim();
  return raw.length >= 32 ? createHash("sha256").update(`mayfly-admin-two-step:${raw}`).digest() : null;
}

const SEALED = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * The secret as it is saved: encrypted (AES-256-GCM) with MAYFLY_SECRETS_KEY, so the state file, MongoDB and backups
 * never hold it in plain text. Without that key it is saved as it is, as before.
 */
export function sealSecret(secret: string) {
  const key = secretsKey();
  if (!key) return secret;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** The base32 secret from what was saved, or null when it can't be read (sealed with another key, or no key). */
export function openSecret(stored: string): string | null {
  if (SECRET.test(stored)) return stored;
  if (!SEALED.test(stored)) return null;
  const key = secretsKey();
  if (!key) return null;
  const [, iv, tag, data] = stored.split(".");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plain = Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    return SECRET.test(plain) ? plain : null;
  } catch {
    return null;
  }
}

/** Whether a saved secret is still in plain text while a key to seal it is available. */
export function needsSealing(stored: string) {
  return SECRET.test(stored) && secretsKey() !== null;
}

/** The 6-digit code for one time step. */
export function codeAt(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, "0");
}

export function stepOf(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / STEP_SECONDS);
}

/** Digits only: "123 456" and "123-456" are fine. */
export function cleanCode(raw: unknown) {
  return typeof raw === "string" ? raw.replace(/[\s-]/g, "") : "";
}

/**
 * The time step a code matches (this one, or one either side for a phone clock that is a little off), or null.
 * A step at or before `lastStep` is refused so the same code can't sign in twice.
 */
export function matchCode(secret: string | null, raw: unknown, lastStep?: number, nowMs = Date.now()): number | null {
  // No readable secret never matches (an empty HMAC key would give codes anyone can work out).
  if (!secret || !SECRET.test(secret)) return null;
  const code = cleanCode(raw);
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepOf(nowMs);
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep !== undefined && step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** The link authenticator apps understand (tapping it on a phone opens the app). */
export function otpauthUrl(secret: string, host: string, who = "admin") {
  const issuer = "Mayfly";
  const label = encodeURIComponent(`${issuer} ${who.replace(/[:\u0000-\u001f]/g, "").slice(0, 80)} (${host})`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

/** The secret in groups of four, easier to type into an app by hand. */
export function groupedSecret(secret: string) {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/** Set MAYFLY_ADMIN_TWO_STEP=off on the server to sign in with the token alone (if the phone is lost). */
export function twoStepSwitchedOff() {
  return /^(off|0|false|no)$/i.test((process.env.MAYFLY_ADMIN_TWO_STEP ?? "").trim());
}

const SECRET = /^[A-Z2-7]{16,64}$/;

function savedSecret(value: string) {
  return SECRET.test(value) || (SEALED.test(value) && value.length <= 400);
}

export function asAdminTwoStep(value: unknown): AdminTwoStep | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.secret !== "string" || !savedSecret(raw.secret) || typeof raw.enabledAt !== "string") return undefined;
  const lastStep = typeof raw.lastStep === "number" && Number.isInteger(raw.lastStep) && raw.lastStep > 0 ? raw.lastStep : undefined;
  return { secret: raw.secret, enabledAt: raw.enabledAt, ...(lastStep ? { lastStep } : {}) };
}

export function asAdminTwoStepPending(value: unknown): AdminTwoStepPending | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.secret !== "string" || !savedSecret(raw.secret) || typeof raw.at !== "string") return undefined;
  return { secret: raw.secret, at: raw.at };
}

/**
 * Recovery codes, for a client who lost their phone: ten one-time codes such as "k7d2m-9xq4p" (50 random bits each),
 * shown once when two-step sign-in is turned on. Only their sha256 hashes are kept.
 */
const RECOVERY_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const RECOVERY_COUNT = 10;

export function newRecoveryCodes(count = RECOVERY_COUNT) {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let raw = "";
    for (let j = 0; j < 10; j += 1) raw += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

/** "K7D2M 9XQ4P", "k7d2m-9xq4p" and "k7d2m9xq4p" are the same code. */
export function cleanRecoveryCode(raw: unknown) {
  if (typeof raw !== "string") return "";
  const clean = raw.toLowerCase().replace(/[\s-]/g, "");
  return /^[0-9a-hjkmnp-tv-z]{10}$/.test(clean) ? clean : "";
}

export function hashRecoveryCode(code: string) {
  return createHash("sha256").update(`mayfly-recovery:${cleanRecoveryCode(code)}`).digest("hex");
}

/** The index of the saved hash this recovery code matches, or -1. */
export function matchRecoveryCode(hashes: string[] | undefined, raw: unknown) {
  const clean = cleanRecoveryCode(raw);
  if (!clean || !hashes?.length) return -1;
  const given = Buffer.from(hashRecoveryCode(clean));
  let found = -1;
  hashes.forEach((hash, index) => {
    const saved = Buffer.from(hash);
    if (saved.length === given.length && timingSafeEqual(saved, given) && found < 0) found = index;
  });
  return found;
}

/** A client's two-step sign-in (on their user record): the app secret and the unused recovery codes' hashes. */
export type UserTwoStep = AdminTwoStep & { recovery: string[] };

const RECOVERY_HASH = /^[0-9a-f]{64}$/;

export function asUserTwoStep(value: unknown): UserTwoStep | undefined {
  const base = asAdminTwoStep(value);
  if (!base) return undefined;
  const raw = (value as Record<string, unknown>).recovery;
  const recovery = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string" && RECOVERY_HASH.test(item)).slice(0, RECOVERY_COUNT) : [];
  return { ...base, recovery };
}

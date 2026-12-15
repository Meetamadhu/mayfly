/**
 * Hides secrets in log lines before anyone sees them: build output, what a preview app printed, and anything else
 * shown on the Logs tab. Two layers:
 *
 *  1. Known values: the repository's preview variables (and any other values the caller passes) are replaced
 *     wherever they appear. Values under 4 characters stay, so ordinary words aren't blanked.
 *  2. Shapes: things that look like a secret even when Mayfly doesn't know the value, such as a password in a
 *     connection string, `API_KEY=...`, a bearer token, a private key, or a well-known token format.
 *
 * Masking is best effort. It is a second line of defence: logs are only ever shown to the preview's own team and
 * the Mayfly admin.
 */

export const HIDDEN = "[hidden]";
const MAX_LINE_CHARS = 1000;

/** Well-known token formats, hidden wherever they appear. */
const TOKEN_SHAPES: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key ids
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}\b/g, // Stripe
  /\brzp_(?:live|test)_[A-Za-z0-9]{8,}\b/g, // Razorpay
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, // Slack tokens
  /\bhooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g, // Slack webhooks
  /\bdiscord(?:app)?\.com\/api\/webhooks\/[A-Za-z0-9/_-]+/g, // Discord webhooks
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, // JWTs
  /\bAIza[A-Za-z0-9_-]{35}\b/g, // Google API keys
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g, // OpenAI / Anthropic style keys
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g, // SendGrid
  /\bnpm_[A-Za-z0-9]{36}\b/g, // npm
];

/** Names that say the value after them is secret: API_KEY=..., "password": "...", --token ... */
const SECRET_NAME =
  "[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|passwd|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?|authorization|cookie|session[_-]?id|signature|dsn)[A-Za-z0-9_.-]*";
const NAMED_VALUE = new RegExp(`(${SECRET_NAME})(\\s*["']?\\s*[:=]\\s*["']?)([^\\s"',;&}]+)`, "gi");
/** user:password@ in any URL (database, Redis, AMQP, HTTP). */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):([^\s@/]+)@/gi;
/** Authorization: Bearer xyz / Basic xyz, and a bare "Bearer xyz". */
const BEARER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/** The known values to hide, longest first so a value that contains another is hidden whole. */
export function secretValues(values: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const value of values) {
    for (const part of [value, ...String(value).split(/\r?\n/)]) {
      const trimmed = part.trim();
      if (trimmed.length >= 4) out.add(trimmed);
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/** One line, with every secret Mayfly can recognise replaced by [hidden], and cut to 1000 characters. */
export function maskLine(line: string, known: string[] = []): string {
  let out = String(line).replace(/\s+$/, "");
  for (const secret of known) if (out.includes(secret)) out = out.split(secret).join(HIDDEN);
  if (PRIVATE_KEY.test(out)) return `${HIDDEN} (a private key)`;
  out = out.replace(URL_PASSWORD, (_all, head: string) => `${head}:${HIDDEN}@`);
  out = out.replace(BEARER, (_all, kind: string) => `${kind} ${HIDDEN}`);
  out = out.replace(NAMED_VALUE, (all, name: string, sep: string, value: string) =>
    value === HIDDEN || value.startsWith("[hidden") || /^(?:null|undefined|true|false|none|bearer|basic|token|\*+|\d{1,6})$/i.test(value)
      ? all
      : `${name}${sep}${HIDDEN}`,
  );
  for (const shape of TOKEN_SHAPES) out = out.replace(shape, HIDDEN);
  return out.length > MAX_LINE_CHARS ? `${out.slice(0, MAX_LINE_CHARS)}…` : out;
}

/**
 * Masks a run of lines. A private key spans several lines, so everything from its BEGIN line to its END line is
 * hidden, not only the first.
 */
export function maskLines(lines: string[], known: string[] = []): string[] {
  const out: string[] = [];
  let inKey = false;
  for (const line of lines) {
    if (inKey) {
      if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = false;
      continue;
    }
    if (PRIVATE_KEY.test(line)) {
      inKey = !/-----END [A-Z ]*PRIVATE KEY-----/.test(line);
      out.push(`${HIDDEN} (a private key)`);
      continue;
    }
    out.push(maskLine(line, known));
  }
  return out;
}

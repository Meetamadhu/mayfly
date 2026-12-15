import { alertBody, shortLine, type AlertTarget } from "./alerts";
import type { CreditAlert } from "./credit-alert";

/**
 * Chat alerts for clients: each account can paste a Discord and/or a Slack incoming-webhook link, and Mayfly posts
 * there when credit runs low or out, or when one of its previews fails. The server-wide ALERT_WEBHOOK_URL (alerts.ts)
 * stays the admin's own channel; these links belong to one client and are only ever sent to that client's owner,
 * masked.
 *
 * The links are secrets (anyone holding one can post to the channel), and Mayfly makes the request itself, so a link
 * must be a real Discord or Slack webhook: https, the exact host, no port or user info, the webhook path shape.
 * Anything else is refused, so a client can't point the server at an internal address (SSRF). Redirects are not
 * followed for the same reason.
 */

export type ChatChannel = "discord" | "slack";
export const CHAT_CHANNELS: ChatChannel[] = ["discord", "slack"];

export type ChatHooks = {
  discord?: string;
  slack?: string;
  /** The last credit alert level sent, so each dip is announced once. Cleared when credit recovers. */
  alerted?: CreditAlert["level"];
};

const DISCORD_HOSTS = new Set(["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"]);
const DISCORD_PATH = /^\/api(?:\/v\d{1,2})?\/webhooks\/\d{5,25}\/[\w-]{20,100}$/;
const SLACK_PATH = /^\/services\/[A-Z0-9]{6,20}\/[A-Z0-9]{6,20}\/[A-Za-z0-9]{16,40}$/;

/** The cleaned webhook link, or a reason it can't be used. */
export function checkHook(channel: ChatChannel, raw: unknown): { url: string } | { error: string } {
  const name = channel === "discord" ? "Discord" : "Slack";
  if (typeof raw !== "string" || !raw.trim()) return { error: `Paste the ${name} webhook link.` };
  const value = raw.trim();
  if (value.length > 300) return { error: `That ${name} webhook link is too long.` };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { error: `That isn't a link. Paste the ${name} webhook link.` };
  }
  const host = url.hostname.toLowerCase();
  const plain = url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash;
  if (channel === "discord") {
    if (!plain || !DISCORD_HOSTS.has(host) || !DISCORD_PATH.test(url.pathname)) {
      return { error: "Use a Discord webhook link: https://discord.com/api/webhooks/…" };
    }
  } else if (!plain || host !== "hooks.slack.com" || !SLACK_PATH.test(url.pathname)) {
    return { error: "Use a Slack incoming webhook link: https://hooks.slack.com/services/…" };
  }
  // No query string: Discord's ?wait / ?thread_id aren't needed, and it keeps the stored value predictable.
  return { url: `https://${host}${url.pathname}` };
}

/** Stored hooks from the state file, keeping only links that still pass the check. */
export function asChatHooks(value: unknown): ChatHooks | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const out: ChatHooks = {};
  for (const channel of CHAT_CHANNELS) {
    if (raw[channel] === undefined) continue;
    const checked = checkHook(channel, raw[channel]);
    if ("url" in checked) out[channel] = checked.url;
  }
  if (raw.alerted === "low" || raw.alerted === "out") out.alerted = raw.alerted;
  return Object.keys(out).length ? out : undefined;
}

/**
 * What the owner sees of a saved link: the host and the start of the path, never the token at the end.
 * e.g. "discord.com/api/webhooks/1234…" or "hooks.slack.com/services/T0AB…".
 */
export function maskHook(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const shown = parsed.hostname === "hooks.slack.com" ? parts.slice(0, 2) : parts.slice(0, parts.length - 1);
    const last = shown.pop() ?? "";
    return `${parsed.hostname}/${[...shown, `${last.slice(0, 4)}…`].join("/")}`;
  } catch {
    return "saved";
  }
}

const RANK: Record<CreditAlert["level"], number> = { low: 1, out: 2 };

/**
 * Whether to announce a credit level now. Sends when credit gets worse (fine → low, low → out); quietly lowers or
 * clears the remembered level when credit improves, so the next dip is announced again.
 */
export function creditChatStep(alerted: ChatHooks["alerted"], now: CreditAlert | null): { send: boolean; alerted: ChatHooks["alerted"] } {
  if (!now) return { send: false, alerted: undefined };
  if (!alerted || RANK[now.level] > RANK[alerted]) return { send: true, alerted: now.level };
  return { send: false, alerted: now.level };
}

const rupees = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

export function creditChatText(alert: CreditAlert, siteUrl: string) {
  if (alert.level === "out") {
    return {
      title: "your prepaid credit has run out",
      lines: [`${alert.credit < 0 ? `-${rupees(-alert.credit)}` : rupees(alert.credit)} left. New Pay as you go previews can't start until you add credit.`, `Add credit: ${siteUrl}/checkout`],
    };
  }
  return {
    title: "your prepaid credit is running low",
    lines: [`${rupees(alert.credit)} left (you're warned at ${rupees(alert.warnBelow)}).`, `Add credit: ${siteUrl}/checkout`],
  };
}

/** One message to one channel. Never throws; returns whether the chat accepted it. */
export async function postChat(
  channel: ChatChannel,
  url: string,
  title: string,
  lines: string[],
  send: typeof fetch = fetch,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  // Checked again right before sending, whatever was stored.
  const checked = checkHook(channel, url);
  if ("error" in checked) return { ok: false, error: checked.error };
  const target: AlertTarget = { url: checked.url, kind: channel === "discord" ? "discord" : "text" };
  try {
    const response = await send(target.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(alertBody(target, title, lines.map(shortLine))),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? { ok: true, status: response.status } : { ok: false, status: response.status };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Send to every channel an account has set. Never throws. */
export async function postToAccount(hooks: ChatHooks | undefined, title: string, lines: string[], send: typeof fetch = fetch) {
  const results: { channel: ChatChannel; ok: boolean }[] = [];
  for (const channel of CHAT_CHANNELS) {
    const url = hooks?.[channel];
    if (!url) continue;
    const result = await postChat(channel, url, title, lines, send);
    if (!result.ok) console.warn(`Client ${channel} alert failed${result.status ? ` (${result.status})` : ""}.`);
    results.push({ channel, ok: result.ok });
  }
  return results;
}

import webpush from "web-push";
import { addressOf, mailSettings } from "@/lib/mailer";
import { getConfig } from "@/lib/config";
import { createDoc } from "@/lib/doc-store";

/**
 * Notifications on people's phones and browsers (Web Push). Someone turns them on in their account, on each device.
 * Each message is encrypted for that device and handed to its browser's own push service (Google, Mozilla, Apple or
 * Microsoft), signed with a key pair Mayfly makes the first time it's needed. Losing the keys (data/push.json) means everyone has to turn notifications on again.
 */
export type Device = { userId: string; endpoint: string; p256dh: string; auth: string; addedAt: string };
type PushDoc = { keys: { publicKey: string; privateKey: string } | null; devices: Device[] };
export type Notice = { title: string; body: string; url: string };

const PER_PERSON = 10;
const MAX_DEVICES = 20_000;

/**
 * The address comes from the browser, and Mayfly then sends requests to it. Only the real push services are allowed, so
 * it can't be pointed at anything else, such as an address inside this server's network.
 */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;

export function isPushAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && PUSH_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

export function asDevice(userId: string, raw: unknown): Device | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const keys = (r.keys && typeof r.keys === "object" ? r.keys : r) as Record<string, unknown>;
  if (!isPushAddress(r.endpoint)) return null;
  if (typeof keys.p256dh !== "string" || !/^[\w-]{80,100}={0,2}$/.test(keys.p256dh) || typeof keys.auth !== "string" || !/^[\w-]{16,40}={0,2}$/.test(keys.auth)) return null;
  const addedAt = typeof r.addedAt === "string" && Number.isFinite(Date.parse(r.addedAt)) ? r.addedAt : new Date().toISOString();
  return { userId, endpoint: r.endpoint, p256dh: keys.p256dh, auth: keys.auth, addedAt };
}

const store = createDoc<PushDoc>("push", (value) => {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const keys = raw.keys as PushDoc["keys"] | undefined;
  const devices = (Array.isArray(raw.devices) ? raw.devices : []).flatMap((item: unknown) => {
    const userId = (item as { userId?: unknown } | null)?.userId;
    const device = typeof userId === "string" && /^[\w-]{1,64}$/.test(userId) ? asDevice(userId, item) : null;
    return device ? [device] : [];
  });
  return { keys: keys && typeof keys.publicKey === "string" && typeof keys.privateKey === "string" ? { publicKey: keys.publicKey, privateKey: keys.privateKey } : null, devices };
});

async function pushKeys() {
  return (await store.load()).keys ?? (await store.change((doc) => (doc.keys ??= webpush.generateVAPIDKeys())));
}

/** What a browser needs to turn notifications on. Not a secret. */
export const pushPublicKey = async () => (await pushKeys()).publicKey;

export async function devicesByPerson() {
  const counts = new Map<string, number>();
  for (const device of (await store.load()).devices) counts.set(device.userId, (counts.get(device.userId) ?? 0) + 1);
  return counts;
}

export const addDevice = (device: Device) =>
  store.change((doc) => {
    // A device belongs to whoever turned it on last, so a shared computer doesn't keep showing someone else's.
    const others = doc.devices.filter((item) => item.endpoint !== device.endpoint);
    const own = others.filter((item) => item.userId === device.userId);
    const drop = new Set(own.slice(0, Math.max(0, own.length - PER_PERSON + 1)).map((item) => item.endpoint));
    doc.devices = [...others.filter((item) => !drop.has(item.endpoint)), device].slice(-MAX_DEVICES);
  });

export const removeDevice = (endpoint: string, userId?: string) =>
  store.change((doc) => {
    doc.devices = doc.devices.filter((item) => item.endpoint !== endpoint || (userId !== undefined && item.userId !== userId));
  });

export async function removeDevicesOf(userId: string) {
  if (!(await store.load()).devices.some((item) => item.userId === userId)) return;
  await store.change((doc) => {
    doc.devices = doc.devices.filter((item) => item.userId !== userId);
  });
}

/** Who the push services can write to about these messages. They ask for it, and Apple refuses one that isn't real. */
function contactAddress() {
  const mail = mailSettings();
  if (mail.ok) return `mailto:${addressOf(mail.settings.from)}`;
  const base = getConfig().previewBaseUrl;
  return base.startsWith("https://") ? base : "https://mayflypreviews.cv";
}

/** The request for one device: encrypted body, signature and headers. Separate from sending it, for the tests. */
export function pushRequest(device: Device, notice: Notice, keys: { publicKey: string; privateKey: string }) {
  return webpush.generateRequestDetails({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(notice), {
    TTL: 24 * 60 * 60,
    vapidDetails: { subject: contactAddress(), ...keys },
  });
}

/** To every device this person turned on. Ones that are gone for good are forgotten. Never throws. */
export async function notify(userId: string, notice: Notice): Promise<{ sent: number; error?: string }> {
  let sent = 0;
  let problem: string | undefined;
  try {
    const devices = (await store.load()).devices.filter((device) => device.userId === userId);
    if (!devices.length) return { sent };
    const keys = await pushKeys();
    for (const device of devices) {
      try {
        const request = pushRequest(device, notice, keys);
        const response = await fetch(request.endpoint, { method: "POST", headers: request.headers as Record<string, string>, body: new Uint8Array(request.body ?? []), redirect: "error", signal: AbortSignal.timeout(15_000) });
        if (response.ok) sent += 1;
        else if (response.status === 404 || response.status === 410) await removeDevice(device.endpoint);
        else problem = `The push service answered ${response.status}.`;
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
    }
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  if (problem) console.error(`A notification wasn't sent: ${problem}`);
  return { sent, ...(sent === 0 && problem ? { error: problem } : {}) };
}

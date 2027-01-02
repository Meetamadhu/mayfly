/** Notifications on this device (Web Push), from the browser's side. The server's is server/lib/push.ts. */

export const pushWorks = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(key: string) {
  const text = atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "="));
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

async function subscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export const pushIsOn = async () => pushWorks() && Notification.permission === "granted" && Boolean(await subscription());

async function send(path: string, body: unknown) {
  const response = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!json?.ok) throw new Error(json?.error ?? "That didn't save. Try again.");
}

/** Call from a click: browsers only ask for permission then. Throws with a sentence when it can't be turned on. */
export async function turnPushOn(key: string) {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") throw new Error(answer === "denied" ? "Notifications are blocked for Mayfly in this browser. Allow them in the browser's site settings, then try again." : "Notifications weren't allowed, so nothing changed.");
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  const registration = await navigator.serviceWorker.ready;
  // One made for another key can't be used any more.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const made = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }).catch(() => {
    throw new Error("This browser couldn't turn notifications on. Try again, or use another browser.");
  });
  try {
    await send("/api/account/push", made.toJSON());
  } catch (error) {
    await made.unsubscribe();
    throw error;
  }
}

export async function turnPushOff() {
  const current = await subscription();
  if (!current) return;
  await send("/api/account/push/off", { endpoint: current.endpoint });
  await current.unsubscribe();
}

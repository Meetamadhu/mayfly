import { getConfig } from "./config";

/**
 * Previews on their own address (PREVIEW_OWN_PORTS=1).
 *
 * By default every preview is served under Mayfly's address at /p/<owner>/<name>/<pr>/. Many apps (Next.js, Vite,
 * anything that calls fetch("/api/...")) load their files and data from the root of the address, which then reaches
 * Mayfly instead of the app, so the page shows without styling or data.
 *
 * With PREVIEW_OWN_PORTS=1 each preview gets its own address on the same host name: https://<host>:<port>/. The app
 * sees itself at "/", as it would in production. The port comes from the preview's private gate port, so nothing new
 * has to be saved: gate 4300 is public 14300, gate 4301 is 14301, and so on (see deployer.ts for the gate range).
 *
 * The web server in front of Mayfly (Caddy on AWS) listens on those ports with the same certificate and adds
 * PORT_HEADER, so Mayfly knows which preview a request is for. Links stay /p/... everywhere (comments, the board,
 * the review page) and redirect to the preview's own address, so turning this on or off never breaks a saved link.
 */

export const GATE_FIRST_PORT = 4300;
export const GATE_PORT_SPAN = 100;
/** Public port = gate port + this. 14300-14399 must be open on the server's firewall. */
export const PUBLIC_PORT_OFFSET = 10000;
export const PUBLIC_FIRST_PORT = GATE_FIRST_PORT + PUBLIC_PORT_OFFSET;
export const PUBLIC_LAST_PORT = PUBLIC_FIRST_PORT + GATE_PORT_SPAN - 1;

/** Added by the web server in front of Mayfly on the preview ports only. Anything a visitor sends is replaced. */
export const PORT_HEADER = "x-mayfly-preview-port";
/** Mayfly's own address, sent to the gate so its "Waking up" page links back to Mayfly, not to the app. */
export const HOME_HEADER = "x-mayfly-home";

export function previewsHaveOwnPorts() {
  return /^(1|true|on|yes)$/i.test((process.env.PREVIEW_OWN_PORTS ?? "").trim());
}

/** Mayfly's own address, such as https://13-202-0-130.sslip.io (no trailing slash). */
export function mayflyHome() {
  try {
    return new URL(getConfig().previewBaseUrl).origin;
  } catch {
    return "";
  }
}

export function publicPortForGate(gatePort: number) {
  return gatePort + PUBLIC_PORT_OFFSET;
}

/** The gate port for a public preview port, or null when it isn't one. */
export function gatePortForPublic(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !/^\d{5}$/.test(raw.trim())) return null;
  const port = Number(raw.trim());
  if (port < PUBLIC_FIRST_PORT || port > PUBLIC_LAST_PORT) return null;
  return port - PUBLIC_PORT_OFFSET;
}

/**
 * The host name previews with their own address are served on (PREVIEW_HOST), such as 13-202-0-130.nip.io while
 * Mayfly is 13-202-0-130.sslip.io. On a different site, a preview's scripts can't plant cookies that Mayfly reads
 * (cookies don't keep ports apart, so on Mayfly's own host name they could). Empty means Mayfly's own host name.
 */
export function previewHost() {
  const raw = (process.env.PREVIEW_HOST ?? "").trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(raw)) return "";
  try {
    if (raw === new URL(getConfig().previewBaseUrl).hostname.toLowerCase()) return "";
  } catch {}
  return raw;
}

/** True when previews with their own address are on a host name of their own (not Mayfly's). */
export function previewsOnOwnHost() {
  return previewsHaveOwnPorts() && previewHost() !== "";
}

/** The preview's own address for a path inside the app, such as https://host:14300/products?x=1. */
export function ownPortUrl(gatePort: number, pathAndSearch: string) {
  const home = new URL(getConfig().previewBaseUrl);
  const path = pathAndSearch.startsWith("/") ? pathAndSearch : `/${pathAndSearch}`;
  return `${home.protocol}//${previewHost() || home.hostname}:${publicPortForGate(gatePort)}${path}`;
}

/** Only the web server on this machine may say which preview port a request came in on. */
export function fromThisMachine(remoteAddress: string | undefined) {
  const address = (remoteAddress ?? "").replace(/^::ffff:/, "");
  return address === "127.0.0.1" || address === "::1";
}

/** A home address safe to put into a page or a header: http(s), a host name and an optional port, nothing else. */
export function isSafeHome(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value);
}

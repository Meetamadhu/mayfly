/**
 * Which proxies Express may believe about the visitor's address (X-Forwarded-For) and protocol.
 *
 *   TRUST_PROXY=loopback  a proxy on this machine (deploy/aws: Caddy)
 *   TRUST_PROXY=1 .. 5    that many proxies in front of Mayfly (hosts such as Render, Railway or a load balancer)
 *
 * Anything else, or unset, trusts no proxy. Rate limits and sign-in lockouts count by address, so behind a proxy
 * without this setting every visitor shares one address (and one limit).
 */
export function trustProxySetting(value = process.env.TRUST_PROXY): "loopback" | number | null {
  const text = (value ?? "").trim().toLowerCase();
  if (text === "loopback") return "loopback";
  if (/^[1-5]$/.test(text)) return Number(text);
  return null;
}

let warned = false;

/**
 * Logs once when requests carry X-Forwarded-For but no proxy is trusted: Mayfly is behind a proxy that it doesn't
 * know about, so every visitor counts as the proxy's address.
 */
export function noteForwardedWithoutTrust(headers: Record<string, string | string[] | undefined>, trusted: boolean): void {
  if (warned || trusted || !headers["x-forwarded-for"]) return;
  warned = true;
  console.warn(
    "Warning: requests come through a proxy (X-Forwarded-For) but TRUST_PROXY isn't set, so rate limits and sign-in lockouts treat every visitor as one. Set TRUST_PROXY to the number of proxies in front of Mayfly (or loopback for a proxy on this machine).",
  );
}

/**
 * Who is asking, as the per-visitor limits count it. No imports: the public
 * handlers (handlers.ts, which re-exports these) and the photo-request log
 * (photo-log.ts) both use it.
 */

export interface ClientIpKeyOptions {
  /** How many proxies you run in front of the app, each APPENDING to `X-Forwarded-For`. Default 1. */
  trustProxy?: number;
  /**
   * The app is behind Cloudflare (review RL-06): the visitor is
   * `CF-Connecting-IP`, the address Cloudflare saw — with Cloudflare then
   * nginx, X-Forwarded-For's last entries are Cloudflare's edge, and every
   * visitor through one edge shared a limit. ONLY when every request really
   * comes through Cloudflare: anyone else can send that header.
   */
  cloudflare?: boolean;
}

/**
 * COPIED FROM @adminigloo/scheduling's handlers.ts; change both or neither.
 *
 * "ip:" + the caller's address as your proxies saw it, else X-Real-IP, else
 * null (no proxy headers at all: a laptop, a test). Not the FIRST entry of
 * X-Forwarded-For: that is whatever the client sent, so a script that made up
 * a new address each time would pass every per-caller limit. The entry
 * `trustProxy` places from the right is the one your own proxy wrote.
 */
export function clientIpKey(req: Request, options: ClientIpKeyOptions = {}): string | null {
  if (options.cloudflare) {
    const visitor = req.headers.get("cf-connecting-ip")?.trim();
    if (visitor) return `ip:${visitor}`;
  }
  const hops = Math.max(1, Math.trunc(Number.isFinite(options.trustProxy) ? (options.trustProxy as number) : 1));
  const chain = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (chain.length > 0) return `ip:${chain[Math.max(0, chain.length - hops)]}`;
  const real = req.headers.get("x-real-ip")?.trim();
  return real ? `ip:${real}` : null;
}

/** `clientIpKey` with options, for `requesterKey`: `createClientIpKey({ trustProxy: 2 })`. */
export function createClientIpKey(options: ClientIpKeyOptions): (req: Request) => string | null {
  return (req) => clientIpKey(req, options);
}

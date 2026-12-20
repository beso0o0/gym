import { z } from "zod";

const ip = z.union([z.ipv4(), z.ipv6()]);

/**
 * The client IP as seen by the outermost TRUSTED proxy, or null if unknown.
 *
 * X-Forwarded-For is client-controlled except for the entries our own proxies append on the
 * right. With `hops` trusted proxies, the client is the hops-th entry from the right; anything
 * further left may be forged. With hops = 0 the header is ignored entirely. Next.js route
 * handlers do not expose the socket address, so the IP is then unknown and only the per-staff
 * rate limit applies.
 */
export function clientIpFrom(headers: Headers, hops: number): string | null {
  if (hops <= 0) return null;
  const header = headers.get("x-forwarded-for");
  if (!header || header.length > 1_000) return null;
  const entries = header.split(",").map((s) => s.trim());
  if (entries.length < hops) return null;
  const parsed = ip.safeParse(entries[entries.length - hops]);
  return parsed.success ? parsed.data : null;
}

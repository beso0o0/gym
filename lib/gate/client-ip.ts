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

/**
 * The address to count rate limits by. IPv4: the address. IPv6: its /64 network, because a single
 * connection usually controls a whole /64 and could otherwise use a new address per request.
 */
export function ipRateBucket(ip: string): string {
  if (!ip.includes(":")) return ip;
  let canonical: string;
  try {
    canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1); // lowercase, "::" compressed, no dotted quad
  } catch {
    return ip;
  }
  const [head, tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  // IPv4-mapped (::ffff:a.b.c.d): the client is the IPv4 address, not the shared ::/64.
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") return groups.join(":");
  return `${groups.slice(0, 4).join(":")}::/64`;
}

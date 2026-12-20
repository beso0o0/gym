import "server-only";
import { createHash } from "node:crypto";
import { REDIS_UNAVAILABLE, tryRedis } from "./safe";

/** Scans per scanning staff account per window. A busy door is well under one scan per second. */
export const GATE_STAFF_LIMIT = 60;
/** Scans per client IP per window (several scanning devices may share one IP). */
export const GATE_IP_LIMIT = 120;
export const GATE_RATE_WINDOW_MS = 60_000;

export const gateStaffKey = (staffId: string) => `gym:ratelimit:gate-staff:${staffId}`;
/** Hashed so raw IPs are not stored in Redis. */
export const gateIpKey = (ip: string) =>
  `gym:ratelimit:gate-ip:${createHash("sha256").update(ip).digest("hex").slice(0, 32)}`;

const WARN_INTERVAL_MS = 60_000;
let lastFailOpenWarning = 0;

/**
 * Fixed-window counter. INCR and PEXPIRE ... NX run in one MULTI, so the counter and its TTL are
 * set atomically: a key can never be left without an expiry.
 *
 * Returns true if the request is allowed.
 *
 * FAIL OPEN: if Redis is unavailable the request is ALLOWED (with a warning at most once per
 * minute). Rationale: the gate endpoint already requires a staff session, and the protections
 * that matter (single-use nonce, cooldown, one check-in per scan) are enforced by Postgres, not
 * Redis. Failing closed would lock every member out of the building during a cache outage.
 */
export async function hitRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const count = await tryRedis(async (r) => {
    const replies = await r.multi().incr(key).pexpire(key, windowMs, "NX").exec();
    const incr = replies?.[0];
    if (!incr || incr[0] || typeof incr[1] !== "number") throw new Error("bad MULTI reply");
    return incr[1];
  }, REDIS_UNAVAILABLE);

  if (count === REDIS_UNAVAILABLE) {
    const now = Date.now();
    if (now - lastFailOpenWarning >= WARN_INTERVAL_MS) {
      lastFailOpenWarning = now;
      console.warn("[rate-limit] Redis unavailable; failing open (Postgres still enforces nonce and cooldown)");
    }
    return true;
  }
  return count <= limit;
}

/** Tests only: reset the once-per-interval warning throttle. */
export function resetFailOpenWarningForTests() {
  lastFailOpenWarning = 0;
}

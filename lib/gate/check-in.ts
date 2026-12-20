import "server-only";
import type { SessionUser } from "@/lib/auth";
import { recordCheckIn } from "@/lib/data/check-ins";
import { getGateMembershipState } from "@/lib/data/memberships";
import { claimNonce } from "@/lib/redis/nonce";
import {
  GATE_IP_LIMIT,
  GATE_RATE_WINDOW_MS,
  GATE_STAFF_LIMIT,
  gateIpKey,
  gateStaffKey,
  hitRateLimit,
} from "@/lib/redis/rate-limit";
import { gateCooldownSeconds, gateSecrets } from "./config";
import { gateFail, type GateResult } from "./result";
import { verifyGateToken } from "./token";

/**
 * One gate scan. Caller must have checked role TRAINER or ADMIN and parsed the body.
 * The member is identified ONLY by the verified token; the request carries no user id.
 *
 * Order: rate limit -> signature/expiry -> single-use nonce (Redis fast path) -> membership
 * (cache, then Postgres) -> cooldown + insert (one Postgres transaction, advisory lock per member).
 */
export async function performGateCheckIn(
  staff: SessionUser,
  token: string,
  clientIp: string | null,
  now: Date = new Date(),
): Promise<GateResult> {
  const [staffAllowed, ipAllowed] = await Promise.all([
    hitRateLimit(gateStaffKey(staff.id), GATE_STAFF_LIMIT, GATE_RATE_WINDOW_MS),
    clientIp ? hitRateLimit(gateIpKey(clientIp), GATE_IP_LIMIT, GATE_RATE_WINDOW_MS) : Promise.resolve(true),
  ]);
  if (!staffAllowed || !ipAllowed) return gateFail("RATE_LIMITED");

  const verified = verifyGateToken(token, gateSecrets, now);
  if (!verified.ok) return gateFail(verified.error);
  const { u: userId, n: nonce, e: exp } = verified.payload;

  // Burns the nonce on first sight, even if this scan is then rejected: a token is single-use.
  // "unavailable" (Redis down) falls through: Postgres UNIQUE (token_nonce) still decides.
  const claim = await claimNonce(nonce, exp * 1000 - now.getTime() + 5_000);
  if (claim === "replayed") return gateFail("REPLAYED");

  const membership = await getGateMembershipState(userId, now);
  if (membership.state === "frozen") return gateFail("FROZEN");
  if (membership.state !== "active") return gateFail("NO_ACTIVE_MEMBERSHIP");

  const recorded = await recordCheckIn({ userId, scannedBy: staff.id, nonce, cooldownSeconds: gateCooldownSeconds });
  if (!recorded.ok) return gateFail(recorded.error);
  // endsAt comes from the membership state read above (cache, then Postgres): no extra query.
  return { ok: true, member: { name: recorded.memberName }, membership: { endsAt: membership.endsAt.toISOString() } };
}

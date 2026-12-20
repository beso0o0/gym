import "server-only";
import { z } from "zod";
import { REDIS_UNAVAILABLE, tryRedis } from "./safe";

/**
 * Cached gate view of a member's membership. Postgres stays the source of truth: entries live at
 * most 60s and every membership write deletes the key after its commit (invalidateMembershipCache).
 */
export const MEMBERSHIP_CACHE_TTL_MS = 60_000;
/** Generation keys outlive any cache fill (a fill takes milliseconds). */
const GENERATION_TTL_MS = 10 * 60_000;

export const gateMembershipStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("active"), endsAt: z.coerce.date() }),
  z.object({ state: z.literal("frozen") }),
  z.object({ state: z.literal("none") }),
]);
export type GateMembershipState = z.infer<typeof gateMembershipStateSchema>;

const key = (userId: string) => `gym:membership:${userId}`;
const generationKey = (userId: string) => `gym:membership-gen:${userId}`;

/**
 * A cache miss is filled from Postgres, but a membership write can commit and invalidate while
 * that read is in flight; writing the (now stale) result afterwards would undo the invalidation
 * for up to 60s. So each user has a generation counter, bumped by every invalidation. A fill reads
 * the generation BEFORE querying Postgres and writes only if it is unchanged (atomic in Lua).
 */
const SET_IF_GENERATION = `
local current = redis.call("GET", KEYS[2])
if current == false then current = "" end
if current ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
return 1
`;

export type CacheLookup = {
  /** The cached state, or null on a miss, a malformed entry, or Redis being unavailable. */
  value: GateMembershipState | null;
  /** Generation seen with this lookup; pass it to writeMembershipCache. null = do not write. */
  generation: string | null;
};

export async function readMembershipCache(userId: string): Promise<CacheLookup> {
  const replies = await tryRedis((r) => r.mget(key(userId), generationKey(userId)), REDIS_UNAVAILABLE);
  if (replies === REDIS_UNAVAILABLE) return { value: null, generation: null };
  const [raw, generation] = replies;
  return { value: parseEntry(raw), generation: generation ?? "" };
}

function parseEntry(raw: string | null): GateMembershipState | null {
  if (raw === null) return null;
  try {
    const parsed = gateMembershipStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Best effort, and only if no invalidation happened since `generation` was read.
 * An active entry never outlives the membership's end.
 */
export async function writeMembershipCache(
  userId: string,
  value: GateMembershipState,
  generation: string | null,
  now = Date.now(),
): Promise<void> {
  if (generation === null) return;
  const ttl =
    value.state === "active"
      ? Math.min(MEMBERSHIP_CACHE_TTL_MS, value.endsAt.getTime() - now)
      : MEMBERSHIP_CACHE_TTL_MS;
  if (ttl <= 0) return;
  await tryRedis(
    (r) => r.eval(SET_IF_GENERATION, 2, key(userId), generationKey(userId), generation, JSON.stringify(value), ttl),
    null,
  );
}

/**
 * THE invalidation helper: every membership write calls it right after its transaction commits.
 * Bumps the generation (so in-flight fills cannot write a stale state back) and deletes the entry,
 * in one MULTI. If Redis is down this is lost; the entry is then stale for at most its 60s TTL,
 * and reads during the outage go to Postgres anyway.
 */
export async function invalidateMembershipCache(userId: string): Promise<void> {
  const result = await tryRedis(
    (r) => r.multi().incr(generationKey(userId)).pexpire(generationKey(userId), GENERATION_TTL_MS).del(key(userId)).exec(),
    REDIS_UNAVAILABLE,
  );
  if (result === REDIS_UNAVAILABLE || result === null || result.some(([error]) => error)) {
    console.warn("[redis] membership cache invalidation failed; entry expires within its TTL");
  }
}

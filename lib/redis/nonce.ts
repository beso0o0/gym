import "server-only";
import { tryRedis } from "./safe";

export type NonceClaim = "claimed" | "replayed" | "unavailable";

/**
 * Fast-path replay check: SET NX claims the nonce atomically (never GET-then-SET).
 * "unavailable" means Redis could not answer; the check_ins.token_nonce UNIQUE constraint in
 * Postgres is the real guarantee and still rejects a replay of an accepted token.
 */
export async function claimNonce(nonce: string, ttlMs: number): Promise<NonceClaim> {
  return tryRedis(
    async (r) => ((await r.set(`gym:gate-nonce:${nonce}`, "1", "PX", Math.max(1, ttlMs), "NX")) === "OK" ? "claimed" : "replayed"),
    "unavailable" as const,
  );
}

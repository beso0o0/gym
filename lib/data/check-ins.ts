import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { checkIns, users } from "@/db/schema";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "./errors";

export type RecordCheckInOutcome =
  | { ok: true; memberName: string }
  | { ok: false; error: "REPLAYED" | "COOLDOWN" };

/**
 * Records one gate check-in. Caller must have checked role TRAINER or ADMIN, verified the token
 * (which is where userId comes from, never the request body) and checked the membership.
 *
 * Why an advisory lock: the cooldown is "no check-in for this member in the last N seconds", a
 * condition over rows that may not exist yet, so no UNIQUE constraint can express it. A
 * transaction-scoped advisory lock keyed on the member serialises concurrent scans of the SAME
 * member only; the second scan waits, then sees the first one's row and gets COOLDOWN.
 * The nonce check runs before the cooldown check so a replay reports REPLAYED even when Redis
 * (the fast-path replay check) is down. UNIQUE (token_nonce) is the final backstop.
 */
export async function recordCheckIn(input: {
  userId: string;
  scannedBy: string;
  nonce: string;
  cooldownSeconds: number;
}): Promise<RecordCheckInOutcome> {
  try {
    return await db.transaction(async (tx): Promise<RecordCheckInOutcome> => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"gate:" + input.userId}, 0))`);

      const [replayed] = await tx
        .select({ id: checkIns.id })
        .from(checkIns)
        .where(eq(checkIns.tokenNonce, input.nonce))
        .limit(1);
      if (replayed) return { ok: false, error: "REPLAYED" };

      const [recent] = await tx
        .select({ id: checkIns.id })
        .from(checkIns)
        .where(
          and(
            eq(checkIns.userId, input.userId),
            // DB clock on both sides: checked_in_at defaults to now().
            gt(checkIns.checkedInAt, sql`now() - make_interval(secs => ${input.cooldownSeconds}::double precision)`),
          ),
        )
        .limit(1);
      if (recent) return { ok: false, error: "COOLDOWN" };

      await tx.insert(checkIns).values({ userId: input.userId, scannedBy: input.scannedBy, tokenNonce: input.nonce });

      const [member] = await tx.select({ name: users.name }).from(users).where(eq(users.id, input.userId));
      return { ok: true, memberName: member?.name ?? "" };
    });
  } catch (error) {
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return { ok: false, error: "REPLAYED" };
    throw error;
  }
}

import "server-only";
import { and, desc, eq, gt, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { membershipEvents, memberships, ROLE, users, type Membership } from "@/db/schema";
import { AuthError, canManageFreeze, type SessionUser } from "@/lib/auth";
import { SEED_USER_IDS } from "@/lib/demo/seed-ids";
import type { CreateMembershipInput } from "@/lib/validation";
import {
  invalidateMembershipCache,
  readMembershipCache,
  writeMembershipCache,
  type GateMembershipState,
} from "@/lib/redis/membership-cache";
import { DomainError, pgErrorCode, PG_UNIQUE_VIOLATION } from "./errors";
import { membershipScope } from "./scopes";

// Every write below calls invalidateMembershipCache(userId) AFTER its statement or transaction has
// committed, so the gate never serves a pre-write state for up to 60s.

/** A "current" plan blocks starting another one; enforced by memberships_one_current_per_user. */
const CURRENT_STATUSES_SQL = sql`${memberships.status} in ('active', 'frozen')`;

/** Serialises every plan start (admin assign, purchase webhook) and renewal apply for one user. */
export async function lockMembershipsOf(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`membership:${userId}`}, 0))`);
}

/**
 * THE way to start a plan, inside the caller's transaction. Returns null if the user already has a
 * current (active or frozen) plan; never throws a unique violation for that case.
 * 1. Per-user advisory lock, so concurrent starts for one user run one after another.
 * 2. Lapsed plans (status still 'active', ends_at passed) become 'expired': expiry is otherwise only
 *    derived from the date, and the unique index would count them as current.
 * 3. INSERT ... ON CONFLICT on the partial unique index: atomic "insert unless one is current".
 * The caller invalidates the membership cache after commit.
 */
export async function startMembershipInTx(
  tx: Tx,
  userId: string,
  plan: { plan: string; startsAt: Date; endsAt: Date },
): Promise<Membership | null> {
  await lockMembershipsOf(tx, userId);
  await tx
    .update(memberships)
    .set({ status: "expired" })
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), lte(memberships.endsAt, sql`now()`)));
  const [created] = await tx
    .insert(memberships)
    .values({ userId, plan: plan.plan, startsAt: plan.startsAt, endsAt: plan.endsAt })
    .onConflictDoNothing({ target: memberships.userId, where: CURRENT_STATUSES_SQL })
    .returning();
  return created ?? null;
}

/**
 * Caller must have checked role ADMIN. Memberships can only be granted to MEMBER users, and only
 * when the member has no current (active or frozen) plan: CONFLICT otherwise.
 */
export async function createMembership(input: CreateMembershipInput): Promise<Membership> {
  const created = await db.transaction(async (tx) => {
    const [member] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.userId), eq(users.role, ROLE.MEMBER)))
      .limit(1);
    if (!member) throw new DomainError("NOT_FOUND");
    // Whitelisted fields only.
    const row = await startMembershipInTx(tx, member.id, {
      plan: input.plan,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
    });
    if (!row) throw new DomainError("CONFLICT");
    return row;
  });
  await invalidateMembershipCache(created.userId); // after commit
  return created;
}

export async function getMembership(viewer: SessionUser, membershipId: string): Promise<Membership> {
  const [row] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.id, membershipId), membershipScope(viewer)))
    .limit(1);
  if (!row) throw new DomainError("NOT_FOUND");
  return row;
}

export async function listMemberships(viewer: SessionUser): Promise<Membership[]> {
  return db.select().from(memberships).where(membershipScope(viewer));
}

/**
 * Transition active -> cancelled only. Caller must have checked role MEMBER or ADMIN.
 * The status check is in the UPDATE, so two concurrent cancels produce exactly one transition.
 */
export async function cancelMembership(viewer: SessionUser, membershipId: string): Promise<Membership> {
  const [updated] = await db
    .update(memberships)
    .set({ status: "cancelled" })
    .where(and(eq(memberships.id, membershipId), membershipScope(viewer), eq(memberships.status, "active")))
    .returning();
  if (updated) {
    await invalidateMembershipCache(updated.userId);
    return updated;
  }
  await getMembership(viewer, membershipId); // throws NOT_FOUND if missing or not in scope
  throw new DomainError("INVALID_STATE");
}

// ---- Staff lifecycle: freeze / unfreeze (TRAINER or ADMIN), renew (ADMIN) ----------------------
// Freeze/unfreeze apply to ANY membership for TRAINER and ADMIN (owner decision: coaches handle
// freezes at the desk), so no row scope applies; renew callers must have checked role ADMIN.
// Each transition puts the allowed source status in the UPDATE's WHERE, so concurrent calls make
// exactly one transition; the losers get INVALID_STATE (or NOT_FOUND for an unknown id).

export const membershipTransitionSchema = z.strictObject({ membershipId: z.uuid() });
export const renewMembershipSchema = z.strictObject({ membershipId: z.uuid(), endsAt: z.coerce.date() });
export type RenewMembershipInput = z.infer<typeof renewMembershipSchema>;

async function notFoundOrInvalidState(membershipId: string): Promise<never> {
  const [exists] = await db.select({ id: memberships.id }).from(memberships).where(eq(memberships.id, membershipId));
  throw new DomainError(exists ? "INVALID_STATE" : "NOT_FOUND");
}

function assertFreezeManager(actor: SessionUser): void {
  if (!canManageFreeze(actor)) throw new AuthError("FORBIDDEN");
}

/**
 * active -> frozen. Records frozen_at (so unfreezing gives the frozen time back) and frozen_by, and
 * writes a membership_events row in the same transaction: no transition, no event.
 */
export async function freezeMembership(actor: SessionUser, membershipId: string): Promise<Membership> {
  assertFreezeManager(actor);
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(memberships)
      .set({ status: "frozen", frozenAt: sql`now()`, frozenBy: actor.id })
      .where(
        and(
          eq(memberships.id, membershipId),
          eq(memberships.status, "active"),
          actor.id === SEED_USER_IDS.owner ? ne(memberships.userId, SEED_USER_IDS.memberNour) : undefined,
        ),
      )
      .returning();
    if (row) await tx.insert(membershipEvents).values({ membershipId: row.id, actorId: actor.id, action: "freeze" });
    return row;
  });
  if (!updated) return notFoundOrInvalidState(membershipId);
  await invalidateMembershipCache(updated.userId); // after commit
  return updated;
}

/** frozen -> active, extending ends_at by the time spent frozen. Audited like freezeMembership. */
export async function unfreezeMembership(actor: SessionUser, membershipId: string): Promise<Membership> {
  assertFreezeManager(actor);
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(memberships)
      .set({
        status: "active",
        endsAt: sql`${memberships.endsAt} + (now() - ${memberships.frozenAt})`,
        frozenAt: null,
        frozenBy: null,
      })
      .where(
        and(eq(memberships.id, membershipId), eq(memberships.status, "frozen"), sql`${memberships.frozenAt} is not null`),
      )
      .returning();
    if (row) await tx.insert(membershipEvents).values({ membershipId: row.id, actorId: actor.id, action: "unfreeze" });
    return row;
  });
  if (!updated) return notFoundOrInvalidState(membershipId);
  await invalidateMembershipCache(updated.userId); // after commit
  return updated;
}

/**
 * active | expired -> active with a later ends_at. Cancelled and frozen memberships cannot be
 * renewed (unfreeze first). The new end must be after both the current end and the start.
 * Reactivating an expired plan while the member has another current plan -> CONFLICT (the
 * memberships_one_current_per_user index refuses it).
 */
export async function renewMembership(input: RenewMembershipInput): Promise<Membership> {
  let updated: Membership | undefined;
  try {
    [updated] = await db
      .update(memberships)
      .set({ status: "active", endsAt: input.endsAt })
      .where(
        and(
          eq(memberships.id, input.membershipId),
          inArray(memberships.status, ["active", "expired"]),
          lt(memberships.endsAt, input.endsAt),
          lt(memberships.startsAt, input.endsAt),
        ),
      )
      .returning();
  } catch (error) {
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new DomainError("CONFLICT");
    throw error;
  }
  if (!updated) return notFoundOrInvalidState(input.membershipId);
  await invalidateMembershipCache(updated.userId);
  return updated;
}

// ---- Gate read ------------------------------------------------------------------------------------

/**
 * Whether the member may enter now. Cache first (60s TTL, invalidated on every write); on a miss,
 * a malformed entry or Redis being down, Postgres decides and the result is cached best effort.
 * - active: an `active` membership whose period covers now.
 * - frozen: otherwise, a `frozen` membership that has started (its end is paused while frozen).
 * - none:   anything else, including non-MEMBER users.
 */
export async function getGateMembershipState(userId: string, now: Date = new Date()): Promise<GateMembershipState> {
  // The generation is read with the entry, BEFORE Postgres, so a write that commits while we
  // query makes our fill a no-op instead of caching a stale state (see membership-cache.ts).
  const { value: cached, generation } = await readMembershipCache(userId);
  if (cached && !(cached.state === "active" && cached.endsAt.getTime() <= now.getTime())) return cached;

  const state = await loadGateMembershipState(userId, now);
  await writeMembershipCache(userId, state, generation, now.getTime());
  return state;
}

async function loadGateMembershipState(userId: string, now: Date): Promise<GateMembershipState> {
  const [active] = await db
    .select({ endsAt: memberships.endsAt })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(users.role, ROLE.MEMBER),
        eq(memberships.status, "active"),
        lte(memberships.startsAt, now),
        gt(memberships.endsAt, now),
      ),
    )
    .orderBy(desc(memberships.endsAt))
    .limit(1);
  if (active) return { state: "active", endsAt: active.endsAt };

  const [frozen] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(users.role, ROLE.MEMBER),
        eq(memberships.status, "frozen"),
        lte(memberships.startsAt, now),
      ),
    )
    .limit(1);
  return frozen ? { state: "frozen" } : { state: "none" };
}

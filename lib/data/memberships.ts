import "server-only";
import { and, desc, eq, gt, inArray, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { memberships, ROLE, users, type Membership } from "@/db/schema";
import type { SessionUser } from "@/lib/auth";
import type { CreateMembershipInput } from "@/lib/validation";
import {
  invalidateMembershipCache,
  readMembershipCache,
  writeMembershipCache,
  type GateMembershipState,
} from "@/lib/redis/membership-cache";
import { DomainError } from "./errors";
import { membershipScope } from "./scopes";

// Every write below calls invalidateMembershipCache(userId) AFTER its statement has committed
// (single statements auto-commit), so the gate never serves a pre-write state for up to 60s.

/** Caller must have checked role ADMIN. Memberships can only be granted to MEMBER users. */
export async function createMembership(input: CreateMembershipInput): Promise<Membership> {
  const [member] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, input.userId), eq(users.role, ROLE.MEMBER)))
    .limit(1);
  if (!member) throw new DomainError("NOT_FOUND");

  const [created] = await db
    .insert(memberships)
    .values({ userId: member.id, plan: input.plan, startsAt: input.startsAt, endsAt: input.endsAt })
    .returning();
  await invalidateMembershipCache(created.userId);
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

// ---- Admin-only lifecycle: freeze / unfreeze / renew -------------------------------------------
// Callers must have checked role ADMIN (ADMIN sees all memberships, so no extra scope applies).
// Each transition puts the allowed source status in the UPDATE's WHERE, so concurrent calls make
// exactly one transition; the losers get INVALID_STATE (or NOT_FOUND for an unknown id).

export const membershipTransitionSchema = z.strictObject({ membershipId: z.uuid() });
export const renewMembershipSchema = z.strictObject({ membershipId: z.uuid(), endsAt: z.coerce.date() });
export type RenewMembershipInput = z.infer<typeof renewMembershipSchema>;

async function notFoundOrInvalidState(membershipId: string): Promise<never> {
  const [exists] = await db.select({ id: memberships.id }).from(memberships).where(eq(memberships.id, membershipId));
  throw new DomainError(exists ? "INVALID_STATE" : "NOT_FOUND");
}

/** active -> frozen. Records frozen_at so unfreezing can give the frozen time back. */
export async function freezeMembership(membershipId: string): Promise<Membership> {
  const [updated] = await db
    .update(memberships)
    .set({ status: "frozen", frozenAt: sql`now()` })
    .where(and(eq(memberships.id, membershipId), eq(memberships.status, "active")))
    .returning();
  if (!updated) return notFoundOrInvalidState(membershipId);
  await invalidateMembershipCache(updated.userId);
  return updated;
}

/** frozen -> active, extending ends_at by the time spent frozen. */
export async function unfreezeMembership(membershipId: string): Promise<Membership> {
  const [updated] = await db
    .update(memberships)
    .set({
      status: "active",
      endsAt: sql`${memberships.endsAt} + (now() - ${memberships.frozenAt})`,
      frozenAt: null,
    })
    .where(
      and(eq(memberships.id, membershipId), eq(memberships.status, "frozen"), sql`${memberships.frozenAt} is not null`),
    )
    .returning();
  if (!updated) return notFoundOrInvalidState(membershipId);
  await invalidateMembershipCache(updated.userId);
  return updated;
}

/**
 * active | expired -> active with a later ends_at. Cancelled and frozen memberships cannot be
 * renewed (unfreeze first). The new end must be after both the current end and the start.
 */
export async function renewMembership(input: RenewMembershipInput): Promise<Membership> {
  const [updated] = await db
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

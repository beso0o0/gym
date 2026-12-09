import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { memberships, ROLE, users, type Membership } from "@/db/schema";
import type { SessionUser } from "@/lib/auth";
import type { CreateMembershipInput } from "@/lib/validation";
import { DomainError } from "./errors";
import { membershipScope } from "./scopes";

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
  if (updated) return updated;
  await getMembership(viewer, membershipId); // throws NOT_FOUND if missing or not in scope
  throw new DomainError("INVALID_STATE");
}

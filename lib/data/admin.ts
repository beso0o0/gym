import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "@/db";
import { memberships, payments, ROLE, users, type Membership, type Payment } from "@/db/schema";
import { AuthError, canManageFreeze, hasRole, type SessionUser } from "@/lib/auth";
import { SAMPLE_MEMBERS } from "@/lib/demo/samples";
import { SEED_USER_IDS } from "@/lib/demo/seed-ids";

export const ADMIN_MEMBERS_PAGE_SIZE = 25;

/** Admin members table search params. Unknown keys are dropped; bad values fail the parse. */
export const adminMembersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export type AdminMembersQuery = z.infer<typeof adminMembersQuerySchema>;

export const MEMBER_STATES = ["active", "frozen", "expired", "cancelled", "none"] as const;
export type MemberState = (typeof MEMBER_STATES)[number];

export type AdminMemberRow = {
  userId: string;
  name: string;
  email: string;
  state: MemberState;
  membershipId: Membership["id"] | null;
  plan: Membership["plan"] | null;
  endsAt: Membership["endsAt"] | null;
  /** Name of the staff user who froze the current plan; null unless state is frozen (or unknown). */
  frozenByName: string | null;
  /** The public demo admin may not freeze the shared demo member (enforced in freezeMembership). */
  freezeLocked: boolean;
};

/** What the freeze desk (TRAINER or ADMIN) sees: no email, plan or payment data. */
export type FreezeDeskMemberRow = Pick<AdminMemberRow, "userId" | "name" | "state" | "membershipId" | "endsAt">;

export type MembersPage<Row> = { rows: Row[]; total: number; page: number; pageSize: number };

function assertAdmin(viewer: SessionUser): void {
  if (!hasRole(viewer, ROLE.ADMIN)) throw new AuthError("FORBIDDEN");
}

/** Escapes LIKE wildcards so a search for "50%" or "a_b" matches literally. */
export function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Every MEMBER with the membership that best describes them now: an active one covering now
 * first, otherwise the latest by ends_at. One statement (LATERAL join), 25 per page.
 * Shared by the admin table and the freeze desk; callers check the role and pick the columns.
 */
async function queryMembers(viewer: SessionUser, query: AdminMembersQuery): Promise<MembersPage<AdminMemberRow>> {
  const page = query.page ?? 1;
  const frozenByUser = alias(users, "frozen_by_user");

  const current = db
    .select({
      id: memberships.id,
      plan: memberships.plan,
      status: memberships.status,
      endsAt: memberships.endsAt,
      frozenBy: memberships.frozenBy,
    })
    .from(memberships)
    .where(eq(memberships.userId, users.id))
    .orderBy(
      sql`(${memberships.status} = 'active' and ${memberships.startsAt} <= now() and ${memberships.endsAt} > now()) desc`,
      desc(memberships.endsAt),
    )
    .limit(1)
    .as("current");

  const publicAdmin = viewer.id === SEED_USER_IDS.owner;
  const seeded = inArray(users.id, [...Object.values(SEED_USER_IDS), ...SAMPLE_MEMBERS.map((m) => m.id)]);
  const filters: SQL[] = [eq(users.role, ROLE.MEMBER)];
  if (query.q) {
    const pattern = likeContains(query.q);
    filters.push(or(ilike(users.name, pattern), and(publicAdmin ? seeded : undefined, ilike(users.email, pattern)))!);
  }

  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: publicAdmin
        ? sql<string>`case when ${seeded} then ${users.email}
            else left(split_part(${users.email}, '@', 1), 2) || '***@' || split_part(${users.email}, '@', 2) end`
        : users.email,
      membershipId: current.id,
      plan: current.plan,
      endsAt: current.endsAt,
      state: sql<MemberState>`case
        when ${current.id} is null then 'none'
        when ${current.status} = 'active' and ${current.endsAt} <= now() then 'expired'
        else ${current.status}::text
      end`,
      frozenByName: sql<string | null>`case when ${current.status} = 'frozen' then ${frozenByUser.name} end`,
      total: sql<number>`(count(*) over())::int`,
    })
    .from(users)
    .leftJoinLateral(current, sql`true`)
    .leftJoin(frozenByUser, eq(frozenByUser.id, current.frozenBy))
    .where(and(...filters))
    .orderBy(asc(users.name), asc(users.id))
    .limit(ADMIN_MEMBERS_PAGE_SIZE)
    .offset((page - 1) * ADMIN_MEMBERS_PAGE_SIZE);

  return {
    rows: rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      email: r.email,
      state: r.state,
      membershipId: r.membershipId,
      plan: r.plan,
      endsAt: r.endsAt,
      frozenByName: r.frozenByName,
      freezeLocked: publicAdmin && r.userId === SEED_USER_IDS.memberNour,
    })),
    total: rows[0]?.total ?? 0,
    page,
    pageSize: ADMIN_MEMBERS_PAGE_SIZE,
  };
}

/** ADMIN members table. */
export async function listAdminMembers(
  viewer: SessionUser,
  query: AdminMembersQuery,
): Promise<MembersPage<AdminMemberRow>> {
  assertAdmin(viewer);
  return queryMembers(viewer, query);
}

/**
 * Freeze desk on /staff for a TRAINER (TRAINER or ADMIN may call it): any MEMBER, same search and pagination as the admin
 * table (owner decision). Email is searchable but never returned.
 */
export async function listFreezeDeskMembers(
  viewer: SessionUser,
  query: AdminMembersQuery,
): Promise<MembersPage<FreezeDeskMemberRow>> {
  if (!canManageFreeze(viewer)) throw new AuthError("FORBIDDEN");
  const result = await queryMembers(viewer, query);
  return {
    ...result,
    rows: result.rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      state: r.state,
      membershipId: r.membershipId,
      endsAt: r.endsAt,
    })),
  };
}

export type PaymentToReview = Pick<Payment, "id" | "amount" | "currency" | "reviewReason" | "createdAt"> & {
  memberName: string;
};

/** Paid renewals that were NOT applied to a membership (frozen, cancelled, amount mismatch...). */
export async function listPaymentsToReview(viewer: SessionUser): Promise<PaymentToReview[]> {
  assertAdmin(viewer);
  return db
    .select({
      id: payments.id,
      amount: payments.amount,
      currency: payments.currency,
      reviewReason: payments.reviewReason,
      createdAt: payments.createdAt,
      memberName: users.name,
    })
    .from(payments)
    .innerJoin(users, eq(payments.userId, users.id))
    .where(and(eq(payments.status, "paid"), isNotNull(payments.reviewReason)))
    .orderBy(desc(payments.createdAt))
    .limit(50);
}

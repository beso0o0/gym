import "server-only";
import { and, asc, desc, eq, ilike, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { memberships, payments, ROLE, users, type Membership, type Payment } from "@/db/schema";
import { AuthError, hasRole, type SessionUser } from "@/lib/auth";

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
};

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
 */
export async function listAdminMembers(
  viewer: SessionUser,
  query: AdminMembersQuery,
): Promise<{ rows: AdminMemberRow[]; total: number; page: number; pageSize: number }> {
  assertAdmin(viewer);
  const page = query.page ?? 1;

  const current = db
    .select({
      id: memberships.id,
      plan: memberships.plan,
      status: memberships.status,
      endsAt: memberships.endsAt,
    })
    .from(memberships)
    .where(eq(memberships.userId, users.id))
    .orderBy(
      sql`(${memberships.status} = 'active' and ${memberships.startsAt} <= now() and ${memberships.endsAt} > now()) desc`,
      desc(memberships.endsAt),
    )
    .limit(1)
    .as("current");

  const filters: SQL[] = [eq(users.role, ROLE.MEMBER)];
  if (query.q) {
    const pattern = likeContains(query.q);
    filters.push(or(ilike(users.name, pattern), ilike(users.email, pattern))!);
  }

  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      membershipId: current.id,
      plan: current.plan,
      endsAt: current.endsAt,
      state: sql<MemberState>`case
        when ${current.id} is null then 'none'
        when ${current.status} = 'active' and ${current.endsAt} <= now() then 'expired'
        else ${current.status}::text
      end`,
      total: sql<number>`(count(*) over())::int`,
    })
    .from(users)
    .leftJoinLateral(current, sql`true`)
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
    })),
    total: rows[0]?.total ?? 0,
    page,
    pageSize: ADMIN_MEMBERS_PAGE_SIZE,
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

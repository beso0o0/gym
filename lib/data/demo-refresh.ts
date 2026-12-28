import "server-only";
import { and, asc, count, eq, gt, inArray, ne } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { bookings, gymClasses, memberships, ROLE, users } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { env } from "@/lib/env";
import { resetSampleMembers, SAMPLE_MEMBERS } from "@/lib/demo/samples";
import { demoClassesFor } from "@/lib/demo/schedule";
import { SEED_MEMBERSHIP_NOUR_ID, SEED_USER_IDS } from "@/lib/demo/seed-ids";
import { getRedis } from "@/lib/redis/client";
import { invalidateMembershipCache } from "@/lib/redis/membership-cache";
import { lockBookingsOf } from "./bookings";
import { SCHEDULE_HORIZON_DAYS } from "./classes";
import { lockMembershipsOf } from "./memberships";

const DAY_MS = 86_400_000;

/** One day more than members can see, so the last day is still full just before the next daily run. */
const REFRESH_DAYS = SCHEDULE_HORIZON_DAYS + 1;
const PLAN_DAYS = 30;
/** Leaves demo visitors 3 of the MAX_UPCOMING_BOOKINGS. */
export const DEMO_BOOKINGS = 2;
/** Booked classes start after the next daily run (Hobby crons can be an hour late), so both stay upcoming until then. */
const DEMO_BOOKING_LEAD_MS = 26 * 60 * 60 * 1000;

export type DemoRefreshRefusal =
  | "SEED_ACCOUNTS_MISSING"
  | "DEMO_LOGIN_NOT_SEEDED_MEMBER"
  | "DEMO_ADMIN_NOT_SEEDED_OWNER";

/** The refresh stopped before its first write. The code never contains an email or a password. */
export class DemoRefreshRefused extends Error {
  constructor(readonly code: DemoRefreshRefusal) {
    super(code);
    this.name = "DemoRefreshRefused";
  }
}

export type DemoRefreshResult = { classesAdded: number; bookings: number; passwordUpdated: boolean };

/**
 * Brings the public demo back to a known state. System job with no viewer: the caller must have
 * authenticated the scheduler. Safe to run at any time, repeatedly or in parallel.
 *
 * Only changes seeded accounts and adds missing classes. Both login identities are checked
 * before any writes. The owner row serializes concurrent refreshes.
 *
 * Lock order: owner and Nour's user rows -> Nour's booking lock -> Nour's membership lock -> class
 * row -> booking rows. The user row locks do not block foreign-key checks, so a booking in progress
 * never waits for them while holding a later lock.
 */
export async function refreshDemo(
  demoLogin: { email: string; password: string } | undefined,
  now: Date = new Date(),
): Promise<DemoRefreshResult> {
  // The Redis client drops commands until it is connected, and a cron run is usually a cold start.
  // Connecting now, while Postgres works, has it ready for the invalidation at the end.
  getRedis();

  const result = await db.transaction(async (tx): Promise<DemoRefreshResult> => {
    const passwordUpdated = await syncPasswords(tx, demoLogin);
    await resetSampleMembers(tx, now);
    const template = demoClassesFor(REFRESH_DAYS, now);
    const added = await tx
      .insert(gymClasses)
      .values(template.map((c) => ({ ...c, trainerId: SEED_USER_IDS.owner })))
      .onConflictDoNothing({ target: gymClasses.id })
      .returning({ id: gymClasses.id });

    await lockBookingsOf(tx, SEED_USER_IDS.memberNour);
    await resetPlan(tx, now);
    const booked = await resetBookings(
      tx,
      template.map((c) => c.id),
      now,
    );
    return { classesAdded: added.length, bookings: booked, passwordUpdated };
  });

  // Invalidate only after the transaction commits.
  await Promise.all([SEED_USER_IDS.memberNour, ...SAMPLE_MEMBERS.map((m) => m.id)].map(invalidateMembershipCache));
  return result;
}

async function syncPasswords(tx: Tx, demoLogin: { email: string; password: string } | undefined): Promise<boolean> {
  // Locked, so neither password can change between these checks and the commit.
  const [owner] = await tx
    .select({ email: users.email, passwordHash: users.passwordHash })
    .from(users)
    .where(and(eq(users.id, SEED_USER_IDS.owner), eq(users.role, ROLE.ADMIN)))
    .for("no key update");
  const [nour] = await tx
    .select({ email: users.email, passwordHash: users.passwordHash })
    .from(users)
    .where(and(eq(users.id, SEED_USER_IDS.memberNour), eq(users.role, ROLE.MEMBER)))
    .for("no key update");
  if (!owner || !nour) throw new DemoRefreshRefused("SEED_ACCOUNTS_MISSING");
  if (demoLogin && demoLogin.email.toLowerCase() !== nour.email) {
    throw new DemoRefreshRefused("DEMO_LOGIN_NOT_SEEDED_MEMBER");
  }
  if (env.DEMO_ADMIN_EMAIL && env.DEMO_ADMIN_EMAIL.toLowerCase() !== owner.email) {
    throw new DemoRefreshRefused("DEMO_ADMIN_NOT_SEEDED_OWNER");
  }

  let changed = false;
  for (const [id, account, password] of [
    [SEED_USER_IDS.owner, owner, env.DEMO_ADMIN_PASSWORD],
    [SEED_USER_IDS.memberNour, nour, demoLogin?.password],
  ] as const) {
    if (!password || await verifyPassword(account.passwordHash, password)) continue;
    await tx.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, id));
    changed = true;
  }
  return changed;
}

/** Nour's seeded plan becomes active for the next PLAN_DAYS, whatever visitors or staff did to it. */
async function resetPlan(tx: Tx, now: Date): Promise<void> {
  const nour = SEED_USER_IDS.memberNour;
  await lockMembershipsOf(tx, nour);
  // A visitor can cancel the seeded plan and buy another. Close that one first: a member can have
  // only one current plan (memberships_one_current_per_user).
  await tx
    .update(memberships)
    .set({ status: "expired", frozenAt: null, frozenBy: null })
    .where(
      and(
        eq(memberships.userId, nour),
        ne(memberships.id, SEED_MEMBERSHIP_NOUR_ID),
        inArray(memberships.status, ["active", "frozen"]),
      ),
    );
  const plan = {
    userId: nour,
    plan: "monthly",
    status: "active" as const,
    startsAt: new Date(now.getTime() - DAY_MS),
    endsAt: new Date(now.getTime() + PLAN_DAYS * DAY_MS),
    frozenAt: null,
    frozenBy: null,
  };
  await tx
    .insert(memberships)
    .values({ id: SEED_MEMBERSHIP_NOUR_ID, ...plan })
    .onConflictDoUpdate({ target: memberships.id, set: plan, setWhere: eq(memberships.userId, nour) });
}

/** Clears Nour's bookings of classes that have not started, then books the first DEMO_BOOKINGS open ones. */
async function resetBookings(tx: Tx, templateIds: string[], now: Date): Promise<number> {
  const nour = SEED_USER_IDS.memberNour;
  await tx.delete(bookings).where(
    and(
      eq(bookings.userId, nour),
      inArray(bookings.classId, tx.select({ id: gymClasses.id }).from(gymClasses).where(gt(gymClasses.startsAt, now))),
    ),
  );

  const candidates = await tx
    .select({ id: gymClasses.id })
    .from(gymClasses)
    .where(
      and(
        inArray(gymClasses.id, templateIds),
        eq(gymClasses.status, "scheduled"),
        gt(gymClasses.startsAt, new Date(now.getTime() + DEMO_BOOKING_LEAD_MS)),
      ),
    )
    .orderBy(asc(gymClasses.startsAt));

  let booked = 0;
  for (const { id } of candidates) {
    if (booked === DEMO_BOOKINGS) break;
    // Same capacity rule as bookClass: lock the class row, then count, so a real member never loses
    // a seat to the demo account and the class is never overbooked.
    const [cls] = await tx
      .select({ capacity: gymClasses.capacity })
      .from(gymClasses)
      .where(and(eq(gymClasses.id, id), eq(gymClasses.status, "scheduled")))
      .for("update");
    if (!cls) continue;
    const [{ taken }] = await tx
      .select({ taken: count() })
      .from(bookings)
      .where(and(eq(bookings.classId, id), eq(bookings.status, "booked")));
    if (taken >= cls.capacity) continue;
    await tx.insert(bookings).values({ userId: nour, classId: id });
    booked++;
  }
  return booked;
}

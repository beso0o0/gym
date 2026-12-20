import "server-only";
import { and, asc, count, eq, gt, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, ROLE, users, type Booking, type GymClass } from "@/db/schema";
import { hasRole, STAFF_ROLES, type SessionUser } from "@/lib/auth";
import type { CreateClassInput } from "@/lib/validation";
import { DomainError } from "./errors";
import { classScope } from "./scopes";

/** The member schedule shows classes starting within this many days, so the list cannot grow unbounded. */
export const SCHEDULE_HORIZON_DAYS = 28;

export type UpcomingClassItem = {
  id: GymClass["id"];
  title: GymClass["title"];
  startsAt: GymClass["startsAt"];
  endsAt: GymClass["endsAt"];
  capacity: GymClass["capacity"];
  trainerName: string;
  bookedCount: number;
  viewerBookingId: Booking["id"] | null;
  viewerBookingStatus: Booking["status"] | null;
};

/**
 * Scheduled classes starting within SCHEDULE_HORIZON_DAYS, with trainer name, booked count, and the caller's own booking status.
 * Classes are shared schedule data (not owned), so any signed-in user may list them.
 * Never returns trainer IDs, emails, or other members' IDs.
 */
export async function listUpcomingClasses(viewer: SessionUser): Promise<UpcomingClassItem[]> {
  const now = new Date();
  const rows = await db
    .select({
      id: gymClasses.id,
      title: gymClasses.title,
      startsAt: gymClasses.startsAt,
      endsAt: gymClasses.endsAt,
      capacity: gymClasses.capacity,
      trainerName: users.name,
      bookedCount: count(bookings.id),
    })
    .from(gymClasses)
    .innerJoin(users, eq(gymClasses.trainerId, users.id))
    .leftJoin(bookings, and(eq(bookings.classId, gymClasses.id), eq(bookings.status, "booked")))
    .where(
      and(
        eq(gymClasses.status, "scheduled"),
        gt(gymClasses.startsAt, now),
        lt(gymClasses.startsAt, new Date(now.getTime() + SCHEDULE_HORIZON_DAYS * 86_400_000)),
      ),
    )
    .groupBy(gymClasses.id, users.name)
    .orderBy(asc(gymClasses.startsAt));

  if (rows.length === 0) return [];

  const ownBookings = await db
    .select({
      id: bookings.id,
      classId: bookings.classId,
      status: bookings.status,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.userId, viewer.id),
        inArray(
          bookings.classId,
          rows.map((r) => r.id),
        ),
      ),
    );
  const byClass = new Map(ownBookings.map((b) => [b.classId, b]));

  return rows.map((row) => {
    const mine = byClass.get(row.id);
    return {
      ...row,
      viewerBookingId: mine?.id ?? null,
      viewerBookingStatus: mine?.status ?? null,
    };
  });
}

/** Caller must have checked role TRAINER or ADMIN. */
export async function createClass(viewer: SessionUser, input: CreateClassInput): Promise<GymClass> {
  let trainerId: string;
  if (hasRole(viewer, ROLE.ADMIN)) {
    if (!input.trainerId) throw new DomainError("INVALID_STATE");
    const [trainer] = await db
      .select({ id: users.id })
      .from(users)
      // An ADMIN can coach too (owner decision), so the assigned trainer may be TRAINER or ADMIN.
      .where(and(eq(users.id, input.trainerId), inArray(users.role, [...STAFF_ROLES])))
      .limit(1);
    if (!trainer) throw new DomainError("NOT_FOUND");
    trainerId = trainer.id;
  } else {
    // A trainer always owns the classes they create; a supplied trainerId is never trusted.
    if (input.trainerId !== undefined && input.trainerId !== viewer.id) throw new DomainError("NOT_FOUND");
    trainerId = viewer.id;
  }

  const [created] = await db
    .insert(gymClasses)
    .values({
      trainerId,
      title: input.title,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      capacity: input.capacity,
    })
    .returning();
  return created;
}

export async function deleteClass(viewer: SessionUser, classId: string): Promise<void> {
  const deleted = await db
    .delete(gymClasses)
    .where(and(eq(gymClasses.id, classId), classScope(viewer)))
    .returning({ id: gymClasses.id });
  if (deleted.length === 0) throw new DomainError("NOT_FOUND");
}

/** Members with an active booking in the class. Trainers: own classes only. */
export async function listClassMembers(viewer: SessionUser, classId: string) {
  const [cls] = await db
    .select({ id: gymClasses.id })
    .from(gymClasses)
    .where(and(eq(gymClasses.id, classId), classScope(viewer)))
    .limit(1);
  if (!cls) throw new DomainError("NOT_FOUND");

  return db
    .select({ id: users.id, name: users.name, email: users.email, bookingId: bookings.id })
    .from(bookings)
    .innerJoin(users, eq(bookings.userId, users.id))
    .where(and(eq(bookings.classId, cls.id), eq(bookings.status, "booked")));
}

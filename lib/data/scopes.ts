import "server-only";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, memberships, ROLE } from "@/db/schema";
import { hasRole, type SessionUser } from "@/lib/auth";

// Row-level scopes, used in WHERE clauses. MEMBER: own rows. TRAINER: rows tied to their
// own classes (Phase 1 decision: trainers see only members booked into their own classes).
// ADMIN: everything.

const allRows = sql`true`;
const noRows = sql`false`;

export function classScope(viewer: SessionUser): SQL {
  if (hasRole(viewer, ROLE.ADMIN)) return allRows;
  if (hasRole(viewer, ROLE.TRAINER)) return eq(gymClasses.trainerId, viewer.id);
  return noRows; // members do not manage classes
}

export function bookingScope(viewer: SessionUser): SQL {
  if (hasRole(viewer, ROLE.ADMIN)) return allRows;
  if (hasRole(viewer, ROLE.TRAINER)) {
    return inArray(
      bookings.classId,
      db.select({ id: gymClasses.id }).from(gymClasses).where(eq(gymClasses.trainerId, viewer.id)),
    );
  }
  return eq(bookings.userId, viewer.id);
}

/** User IDs a trainer may see: members with an active booking in one of the trainer's classes. */
export function trainerMemberIds(trainerId: string) {
  return db
    .selectDistinct({ userId: bookings.userId })
    .from(bookings)
    .innerJoin(gymClasses, eq(bookings.classId, gymClasses.id))
    .where(and(eq(gymClasses.trainerId, trainerId), eq(bookings.status, "booked")));
}

export function membershipScope(viewer: SessionUser): SQL {
  if (hasRole(viewer, ROLE.ADMIN)) return allRows;
  if (hasRole(viewer, ROLE.TRAINER)) return inArray(memberships.userId, trainerMemberIds(viewer.id));
  return eq(memberships.userId, viewer.id);
}

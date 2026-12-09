import "server-only";
import { and, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, type Booking } from "@/db/schema";
import type { SessionUser } from "@/lib/auth";
import { DomainError, PG_UNIQUE_VIOLATION, pgErrorCode } from "./errors";
import { bookingScope } from "./scopes";

/**
 * Books a class for the viewer. Caller must have checked role MEMBER.
 * Concurrency: the class row is locked (FOR UPDATE), so bookings for one class are
 * serialised and the capacity count cannot be raced. UNIQUE (user_id, class_id) is the backstop.
 */
export async function bookClass(viewer: SessionUser, classId: string): Promise<Booking> {
  return db.transaction(async (tx) => {
    const [cls] = await tx
      .select({ id: gymClasses.id, capacity: gymClasses.capacity, startsAt: gymClasses.startsAt })
      .from(gymClasses)
      .where(eq(gymClasses.id, classId))
      .for("update");
    if (!cls) throw new DomainError("NOT_FOUND");
    if (cls.startsAt.getTime() <= Date.now()) throw new DomainError("INVALID_STATE");

    const [existing] = await tx
      .select({ id: bookings.id, status: bookings.status })
      .from(bookings)
      .where(and(eq(bookings.userId, viewer.id), eq(bookings.classId, cls.id)));
    if (existing?.status === "booked") throw new DomainError("CONFLICT");

    const [{ booked }] = await tx
      .select({ booked: count() })
      .from(bookings)
      .where(and(eq(bookings.classId, cls.id), eq(bookings.status, "booked")));
    if (booked >= cls.capacity) throw new DomainError("CLASS_FULL");

    if (existing) {
      // Re-booking after a cancellation reuses the row (one row per user per class).
      const [rebooked] = await tx
        .update(bookings)
        .set({ status: "booked" })
        .where(eq(bookings.id, existing.id))
        .returning();
      return rebooked;
    }
    const [created] = await tx.insert(bookings).values({ userId: viewer.id, classId: cls.id }).returning();
    return created;
  }).catch((error: unknown) => {
    // Backstop: if the lock is ever bypassed, the UNIQUE constraint still yields a clean CONFLICT.
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new DomainError("CONFLICT");
    throw error;
  });
}

export async function getBooking(viewer: SessionUser, bookingId: string): Promise<Booking> {
  const [row] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), bookingScope(viewer)))
    .limit(1);
  if (!row) throw new DomainError("NOT_FOUND");
  return row;
}

export async function listBookings(viewer: SessionUser): Promise<Booking[]> {
  return db.select().from(bookings).where(bookingScope(viewer));
}

/** Only an active booking can be cancelled. The status check is in the UPDATE, so it is atomic. */
export async function cancelBooking(viewer: SessionUser, bookingId: string): Promise<Booking> {
  const [updated] = await db
    .update(bookings)
    .set({ status: "cancelled" })
    .where(and(eq(bookings.id, bookingId), bookingScope(viewer), eq(bookings.status, "booked")))
    .returning();
  if (updated) return updated;
  await getBooking(viewer, bookingId); // throws NOT_FOUND if missing or not in scope
  throw new DomainError("INVALID_STATE");
}

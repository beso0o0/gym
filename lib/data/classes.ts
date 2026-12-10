import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses, ROLE, users, type GymClass } from "@/db/schema";
import { hasRole, type SessionUser } from "@/lib/auth";
import type { CreateClassInput } from "@/lib/validation";
import { DomainError } from "./errors";
import { classScope } from "./scopes";

/** Caller must have checked role TRAINER or ADMIN. */
export async function createClass(viewer: SessionUser, input: CreateClassInput): Promise<GymClass> {
  let trainerId: string;
  if (hasRole(viewer, ROLE.ADMIN)) {
    if (!input.trainerId) throw new DomainError("INVALID_STATE");
    const [trainer] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.trainerId), eq(users.role, ROLE.TRAINER)))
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

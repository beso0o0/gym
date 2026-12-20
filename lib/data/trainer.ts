import "server-only";
import { and, asc, count, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { bookings, gymClasses, users, type GymClass } from "@/db/schema";
import { AuthError, hasRole, STAFF_ROLES, type SessionUser } from "@/lib/auth";
import { SCHEDULE_HORIZON_DAYS } from "./classes";
import { DomainError } from "./errors";

/** How many already-started classes the trainer portal shows (most recent first). */
export const TRAINER_PAST_CLASSES_LIMIT = 20;

export type TrainerClassItem = {
  id: GymClass["id"];
  title: GymClass["title"];
  startsAt: GymClass["startsAt"];
  endsAt: GymClass["endsAt"];
  capacity: GymClass["capacity"];
  status: GymClass["status"];
  bookedCount: number;
  /** Booked members' display names only: no emails, no ids. */
  roster: string[];
};

const rosterSchema = z.array(z.string());

/** TRAINER or ADMIN (an ADMIN can coach too). Every query below is still scoped to trainer_id = viewer.id. */
function assertStaff(viewer: SessionUser): void {
  if (!hasRole(viewer, ...STAFF_ROLES)) throw new AuthError("FORBIDDEN");
}

/** Class columns plus booked count and roster names, aggregated in the same statement (no N+1). */
function selectClassesWithRoster() {
  return db
    .select({
      id: gymClasses.id,
      title: gymClasses.title,
      startsAt: gymClasses.startsAt,
      endsAt: gymClasses.endsAt,
      capacity: gymClasses.capacity,
      status: gymClasses.status,
      bookedCount: count(bookings.id),
      roster: sql<unknown>`coalesce(array_agg(${users.name} order by ${users.name}) filter (where ${bookings.id} is not null), '{}')`,
    })
    .from(gymClasses)
    .leftJoin(bookings, and(eq(bookings.classId, gymClasses.id), eq(bookings.status, "booked")))
    .leftJoin(users, eq(bookings.userId, users.id));
}

function toItem(row: Awaited<ReturnType<ReturnType<typeof selectClassesWithRoster>["execute"]>>[number]): TrainerClassItem {
  return { ...row, roster: rosterSchema.parse(row.roster) };
}

/**
 * The trainer's own classes: those starting in the next SCHEDULE_HORIZON_DAYS days, plus the
 * TRAINER_PAST_CLASSES_LIMIT most recent ones that have already started. One SQL statement.
 * Ownership (trainer_id = viewer) is in the WHERE clause, including inside the past-class subquery.
 */
export async function listTrainerClasses(
  viewer: SessionUser,
  now: Date = new Date(),
): Promise<{ upcoming: TrainerClassItem[]; past: TrainerClassItem[] }> {
  assertStaff(viewer);
  const horizon = new Date(now.getTime() + SCHEDULE_HORIZON_DAYS * 86_400_000);

  const recentPast = db
    .select({ id: gymClasses.id })
    .from(gymClasses)
    .where(and(eq(gymClasses.trainerId, viewer.id), lt(gymClasses.startsAt, now)))
    .orderBy(desc(gymClasses.startsAt))
    .limit(TRAINER_PAST_CLASSES_LIMIT);

  const rows = await selectClassesWithRoster()
    .where(
      and(
        eq(gymClasses.trainerId, viewer.id),
        or(and(gte(gymClasses.startsAt, now), lt(gymClasses.startsAt, horizon)), inArray(gymClasses.id, recentPast)),
      ),
    )
    .groupBy(gymClasses.id)
    .orderBy(asc(gymClasses.startsAt));

  const items = rows.map(toItem);
  const isUpcoming = (c: TrainerClassItem) => c.startsAt.getTime() >= now.getTime();
  return { upcoming: items.filter(isUpcoming), past: items.filter((c) => !isUpcoming(c)).reverse() };
}

/** One of the trainer's own classes. Another trainer's class (or an unknown id) -> NOT_FOUND. */
export async function getTrainerClass(viewer: SessionUser, classId: string): Promise<TrainerClassItem> {
  assertStaff(viewer);
  const [row] = await selectClassesWithRoster()
    .where(and(eq(gymClasses.id, classId), eq(gymClasses.trainerId, viewer.id)))
    .groupBy(gymClasses.id);
  if (!row) throw new DomainError("NOT_FOUND");
  return toItem(row);
}

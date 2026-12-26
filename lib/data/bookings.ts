import "server-only";
import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Db, type Tx } from "@/db";
import {
  bookingStatusEnum,
  bookings,
  gymClasses,
  idempotencyKeys,
  memberships,
  ROLE,
  users,
  type Booking,
  type GymClass,
} from "@/db/schema";
import { hasRole, type SessionUser } from "@/lib/auth";
import {
  BOOKING_RATE_LIMIT,
  BOOKING_RATE_WINDOW_MS,
  bookingRateKey,
  hitStrictRateLimit,
} from "@/lib/redis/rate-limit";
import type { BookClassInput } from "@/lib/validation";
import { DOMAIN_ERROR_CODES, DomainError, PG_UNIQUE_VIOLATION, pgErrorCode } from "./errors";
import { bookingScope } from "./scopes";

/** Members may cancel a booking only until this long before the class starts. */
export const CANCELLATION_CUTOFF_MS = 2 * 60 * 60 * 1000;

/** Active bookings of classes that have not started yet, per member. The UI message repeats this number. */
export const MAX_UPCOMING_BOOKINGS = 5;

const BOOK_CLASS_ACTION = "book_class";

/**
 * The outcome of one booking attempt, as stored in idempotency_keys.response.
 * Parsed on replay (jsonb holds dates as strings); `satisfies` keeps it in step with the table type.
 */
const storedBookingSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  classId: z.uuid(),
  status: z.enum(bookingStatusEnum.enumValues),
  createdAt: z.coerce.date(),
}) satisfies z.ZodType<Booking, unknown>;

const bookingOutcomeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), booking: storedBookingSchema }),
  z.object({ ok: z.literal(false), code: z.enum(DOMAIN_ERROR_CODES) }),
]);
type BookingOutcome = z.infer<typeof bookingOutcomeSchema>;

const failed = (code: Extract<BookingOutcome, { ok: false }>["code"]): BookingOutcome => ({ ok: false, code });

/** Same key + same action + same hash = the same request. Canonical: fixed key order. */
function hashBookRequest(classId: string): string {
  return createHash("sha256").update(JSON.stringify({ classId })).digest("hex");
}

/** The stored outcome of an earlier request with this key; null if the key is new. */
async function storedOutcome(
  tx: Db | Tx,
  viewer: SessionUser,
  idempotencyKey: string,
  requestHash: string,
): Promise<BookingOutcome | null> {
  const [prior] = await tx
    .select({
      action: idempotencyKeys.action,
      requestHash: idempotencyKeys.requestHash,
      response: idempotencyKeys.response,
    })
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, viewer.id), eq(idempotencyKeys.key, idempotencyKey)));
  if (!prior) return null;
  // Same key reused for a different request: refuse, write nothing.
  if (prior.action !== BOOK_CLASS_ACTION || prior.requestHash !== requestHash) return failed("CONFLICT");
  return bookingOutcomeSchema.parse(prior.response);
}

/** The viewer's active membership whose period covers the class start. */
const coveringMembership = (viewer: SessionUser, classStart: Date | typeof gymClasses.startsAt) =>
  and(
    eq(memberships.userId, viewer.id),
    eq(memberships.status, "active"),
    lte(memberships.startsAt, classStart),
    gt(memberships.endsAt, classStart),
  );

/**
 * Cheap rejection without locks or writes: unknown, cancelled or started class, or no membership
 * covering it. Only filters out hopeless attempts; attemptBooking re-checks all of it under locks.
 */
async function assertBookable(viewer: SessionUser, classId: string): Promise<void> {
  const [cls] = await db
    .select({ startsAt: gymClasses.startsAt, status: gymClasses.status, membershipId: memberships.id })
    .from(gymClasses)
    .leftJoin(memberships, coveringMembership(viewer, gymClasses.startsAt))
    .where(eq(gymClasses.id, classId))
    .limit(1);
  if (!cls) throw new DomainError("NOT_FOUND");
  if (cls.status !== "scheduled" || cls.startsAt.getTime() <= Date.now()) throw new DomainError("INVALID_STATE");
  if (!cls.membershipId) throw new DomainError("MEMBERSHIP_REQUIRED");
}

/**
 * Books a class for the viewer. Caller must have checked role MEMBER.
 *
 * Before the transaction, in this order: a stored attempt (same key) is replayed and not counted;
 * then the per-member rate limit; then assertBookable. None of them locks or stores anything, so
 * their errors are not replayed: a retry is simply checked again.
 *
 * Idempotency: the key is claimed (INSERT ... ON CONFLICT DO NOTHING) and its outcome stored in the
 * SAME transaction as the booking. A concurrent retry with the same key blocks on the uncommitted
 * claim, then reads the committed outcome, so a retry can never create a second booking. Domain
 * errors found there are stored too (returned as values so the transaction commits); unexpected errors roll
 * back and release the key, so the client may retry. Keys are scoped to the session user.
 *
 * Lock order is always: idempotency key -> per-user booking lock -> class row -> membership row ->
 * booking row. Only this function (for the viewer's own id) and the demo refresh (second one only,
 * for the seeded member) take the first two, and no flow that locks a class, membership or booking
 * row then waits for them, so there is no cycle.
 */
export async function bookClass(viewer: SessionUser, input: BookClassInput): Promise<Booking> {
  const requestHash = hashBookRequest(input.classId);

  const outcome =
    (await storedOutcome(db, viewer, input.idempotencyKey, requestHash)) ??
    (await claimAndBook(viewer, input, requestHash));
  if (!outcome.ok) throw new DomainError(outcome.code);
  return outcome.booking;
}

async function claimAndBook(viewer: SessionUser, input: BookClassInput, requestHash: string): Promise<BookingOutcome> {
  if (!(await hitStrictRateLimit(bookingRateKey(viewer.id), BOOKING_RATE_LIMIT, BOOKING_RATE_WINDOW_MS))) {
    throw new DomainError("RATE_LIMITED");
  }
  await assertBookable(viewer, input.classId);

  return db
    .transaction(async (tx): Promise<BookingOutcome> => {
      const [claimed] = await tx
        .insert(idempotencyKeys)
        .values({ userId: viewer.id, key: input.idempotencyKey, action: BOOK_CLASS_ACTION, requestHash })
        .onConflictDoNothing({ target: [idempotencyKeys.userId, idempotencyKeys.key] })
        .returning({ id: idempotencyKeys.id });

      if (!claimed) {
        return (await storedOutcome(tx, viewer, input.idempotencyKey, requestHash)) ?? failed("CONFLICT");
      }

      const result = await attemptBooking(tx, viewer, input.classId);
      await tx.update(idempotencyKeys).set({ response: result }).where(eq(idempotencyKeys.id, claimed.id));
      return result;
    })
    .catch((error: unknown): BookingOutcome => {
      // Backstop: if the lock is ever bypassed, the UNIQUE constraint still yields a clean CONFLICT.
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return failed("CONFLICT");
      throw error;
    });
}

/**
 * MAX_UPCOMING_BOOKINGS is a COUNT over the member's bookings of different classes, so no class lock
 * can protect it. This lock makes one member's bookings run one after another.
 */
export async function lockBookingsOf(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`booking:${userId}`}, 0))`);
}

async function attemptBooking(tx: Tx, viewer: SessionUser, classId: string): Promise<BookingOutcome> {
  await lockBookingsOf(tx, viewer.id);

  // Why a row lock: capacity is a COUNT over many booking rows, which no UNIQUE or CHECK constraint
  // can enforce. Locking the single class row (FOR UPDATE) serialises bookings for that class only;
  // other classes are unaffected. Simpler than SERIALIZABLE + retry loops, and no counter column to
  // keep in sync. UNIQUE (user_id, class_id) remains the backstop against double booking.
  const [cls] = await tx
    .select({
      id: gymClasses.id,
      capacity: gymClasses.capacity,
      startsAt: gymClasses.startsAt,
      status: gymClasses.status,
    })
    .from(gymClasses)
    .where(eq(gymClasses.id, classId))
    .for("update");
  if (!cls) return failed("NOT_FOUND");
  if (cls.status !== "scheduled" || cls.startsAt.getTime() <= Date.now()) return failed("INVALID_STATE");

  // The membership must be active and its period must cover the class start.
  // FOR SHARE: a concurrent membership cancellation waits until this booking commits.
  const [membership] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(coveringMembership(viewer, cls.startsAt))
    .limit(1)
    .for("share");
  if (!membership) return failed("MEMBERSHIP_REQUIRED");

  const [existing] = await tx
    .select({ id: bookings.id, status: bookings.status })
    .from(bookings)
    .where(and(eq(bookings.userId, viewer.id), eq(bookings.classId, cls.id)));
  if (existing?.status === "booked") return failed("CONFLICT");

  const [{ upcoming }] = await tx
    .select({ upcoming: count() })
    .from(bookings)
    .innerJoin(gymClasses, eq(bookings.classId, gymClasses.id))
    .where(
      and(
        eq(bookings.userId, viewer.id),
        eq(bookings.status, "booked"),
        eq(gymClasses.status, "scheduled"),
        gt(gymClasses.startsAt, new Date()),
      ),
    );
  if (upcoming >= MAX_UPCOMING_BOOKINGS) return failed("BOOKING_LIMIT");

  const [{ booked }] = await tx
    .select({ booked: count() })
    .from(bookings)
    .where(and(eq(bookings.classId, cls.id), eq(bookings.status, "booked")));
  if (booked >= cls.capacity) return failed("CLASS_FULL");

  if (existing) {
    // Re-booking after a cancellation reuses the row (one row per user per class).
    const [rebooked] = await tx
      .update(bookings)
      .set({ status: "booked" })
      .where(eq(bookings.id, existing.id))
      .returning();
    return { ok: true, booking: rebooked };
  }
  const [created] = await tx.insert(bookings).values({ userId: viewer.id, classId: cls.id }).returning();
  return { ok: true, booking: created };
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

export type MemberBookingItem = {
  id: Booking["id"];
  classId: Booking["classId"];
  status: Booking["status"];
  createdAt: Booking["createdAt"];
  classTitle: GymClass["title"];
  startsAt: GymClass["startsAt"];
  endsAt: GymClass["endsAt"];
  classStatus: GymClass["status"];
  trainerName: string;
};

/** How many already-started bookings listMemberBookings returns (most recent first). */
export const PAST_BOOKINGS_LIMIT = 50;

/**
 * Bookings scoped to the viewer (via bookingScope), enriched with class details and trainer name.
 * Returns every upcoming booking plus the PAST_BOOKINGS_LIMIT most recent past ones, oldest first.
 * Never returns user IDs, trainer IDs, or emails.
 */
export async function listMemberBookings(viewer: SessionUser): Promise<MemberBookingItem[]> {
  const now = new Date();
  const select = () =>
    db
      .select({
        id: bookings.id,
        classId: bookings.classId,
        status: bookings.status,
        createdAt: bookings.createdAt,
        classTitle: gymClasses.title,
        startsAt: gymClasses.startsAt,
        endsAt: gymClasses.endsAt,
        classStatus: gymClasses.status,
        trainerName: users.name,
      })
      .from(bookings)
      .innerJoin(gymClasses, eq(bookings.classId, gymClasses.id))
      .innerJoin(users, eq(gymClasses.trainerId, users.id));

  const [upcoming, past] = await Promise.all([
    select()
      .where(and(bookingScope(viewer), gt(gymClasses.startsAt, now)))
      .orderBy(asc(gymClasses.startsAt)),
    select()
      .where(and(bookingScope(viewer), lte(gymClasses.startsAt, now)))
      .orderBy(desc(gymClasses.startsAt))
      .limit(PAST_BOOKINGS_LIMIT),
  ]);
  return [...past.reverse(), ...upcoming];
}

/**
 * booked -> cancelled. Status, scope and (for members) the cutoff are all in the UPDATE's WHERE,
 * so the transition is atomic. Cancelling an already-cancelled booking is idempotent: it returns
 * the cancelled booking. Staff (TRAINER in own classes, ADMIN) are not bound by the cutoff.
 */
export async function cancelBooking(viewer: SessionUser, bookingId: string): Promise<Booking> {
  const beforeCutoff = hasRole(viewer, ROLE.MEMBER)
    ? inArray(
        bookings.classId,
        db
          .select({ id: gymClasses.id })
          .from(gymClasses)
          .where(gt(gymClasses.startsAt, new Date(Date.now() + CANCELLATION_CUTOFF_MS))),
      )
    : sql`true`;

  const [updated] = await db
    .update(bookings)
    .set({ status: "cancelled" })
    .where(and(eq(bookings.id, bookingId), bookingScope(viewer), eq(bookings.status, "booked"), beforeCutoff))
    .returning();
  if (updated) return updated;

  const current = await getBooking(viewer, bookingId); // throws NOT_FOUND if missing or not in scope
  if (current.status === "cancelled") return current;
  throw new DomainError("CANCELLATION_CLOSED");
}

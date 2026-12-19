import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bookings, gymClasses } from "@/db/schema";
import { bookClass, cancelBooking, listMemberBookings, PAST_BOOKINGS_LIMIT } from "@/lib/data/bookings";
import { listUpcomingClasses, SCHEDULE_HORIZON_DAYS } from "@/lib/data/classes";
import { makeClass, makeMembership, makeUser } from "./helpers";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("listUpcomingClasses", () => {
  it("returns upcoming scheduled classes with trainerName and active bookedCount, excluding past/cancelled", async () => {
    const trainer = await makeUser("TRAINER", "Coach Mona");
    const memberA = await makeUser("MEMBER", "Nour");
    const memberB = await makeUser("MEMBER", "Karim");
    await makeMembership(memberA.id);
    await makeMembership(memberB.id);

    const later = await makeClass(trainer.id, { startsAt: new Date(Date.now() + 2 * DAY), capacity: 10 });
    const sooner = await makeClass(trainer.id, { startsAt: new Date(Date.now() + DAY), capacity: 5 });
    await makeClass(trainer.id, { startsAt: new Date(Date.now() - HOUR) }); // past
    await makeClass(trainer.id, { startsAt: new Date(Date.now() + 3 * DAY), status: "cancelled" }); // cancelled

    const bookingA = await bookClass(memberA, { classId: sooner.id, idempotencyKey: randomUUID() });
    const bookingB = await bookClass(memberB, { classId: sooner.id, idempotencyKey: randomUUID() });
    await cancelBooking(memberB, bookingB.id);

    const forA = await listUpcomingClasses(memberA);
    expect(forA).toHaveLength(2);
    expect(forA.map((c) => c.id)).toEqual([sooner.id, later.id]);
    expect(forA[0]).toMatchObject({
      id: sooner.id,
      trainerName: "Coach Mona",
      capacity: 5,
      bookedCount: 1,
      viewerBookingId: bookingA.id,
      viewerBookingStatus: "booked",
    });

    // Never leaks trainerId, email, or other member booking IDs.
    expect("trainerId" in forA[0]).toBe(false);
    expect("email" in forA[0]).toBe(false);

    // Member B sees their own cancelled booking status, not A's booking ID.
    const forB = await listUpcomingClasses(memberB);
    expect(forB[0]).toMatchObject({
      bookedCount: 1,
      viewerBookingId: bookingB.id,
      viewerBookingStatus: "cancelled",
    });

    // A third member sees neither A's nor B's booking ID.
    const stranger = await makeUser("MEMBER", "Stranger");
    const forStranger = await listUpcomingClasses(stranger);
    expect(forStranger[0]).toMatchObject({
      bookedCount: 1,
      viewerBookingId: null,
      viewerBookingStatus: null,
    });
  });
});

describe("listMemberBookings", () => {
  it("scopes bookings by user and role without leaking other users' IDs or emails", async () => {
    const admin = await makeUser("ADMIN", "Admin");
    const trainerA = await makeUser("TRAINER", "Coach Omar");
    const trainerB = await makeUser("TRAINER", "Coach Salma");
    const memberA = await makeUser("MEMBER", "Nour");
    const memberB = await makeUser("MEMBER", "Karim");
    await makeMembership(memberA.id);
    await makeMembership(memberB.id);

    const classA = await makeClass(trainerA.id, { startsAt: new Date(Date.now() + DAY) });
    const classB = await makeClass(trainerB.id, { startsAt: new Date(Date.now() + 2 * DAY) });

    const bookingA = await bookClass(memberA, { classId: classA.id, idempotencyKey: randomUUID() });
    const bookingB = await bookClass(memberB, { classId: classB.id, idempotencyKey: randomUUID() });

    const listA = await listMemberBookings(memberA);
    expect(listA).toHaveLength(1);
    expect(listA[0]).toMatchObject({
      id: bookingA.id,
      classId: classA.id,
      status: "booked",
      trainerName: "Coach Omar",
      classTitle: classA.title,
    });
    expect("userId" in listA[0]).toBe(false);
    expect("trainerId" in listA[0]).toBe(false);
    expect("email" in listA[0]).toBe(false);

    const listTrainerA = await listMemberBookings(trainerA);
    expect(listTrainerA.map((b) => b.id)).toEqual([bookingA.id]);

    const listAdmin = await listMemberBookings(admin);
    expect(listAdmin.map((b) => b.id)).toEqual([bookingA.id, bookingB.id]);
  });
});

describe("bounded member reads", () => {
  it("lists only classes inside the schedule horizon", async () => {
    const trainer = await makeUser("TRAINER", "Coach Mona");
    const member = await makeUser("MEMBER", "Nour");
    const inside = await makeClass(trainer.id, { startsAt: new Date(Date.now() + (SCHEDULE_HORIZON_DAYS - 1) * DAY) });
    await makeClass(trainer.id, { startsAt: new Date(Date.now() + (SCHEDULE_HORIZON_DAYS + 1) * DAY) });

    const list = await listUpcomingClasses(member);
    expect(list.map((c) => c.id)).toEqual([inside.id]);
  });

  it("returns every upcoming booking plus only the most recent past ones, oldest first", async () => {
    const trainer = await makeUser("TRAINER", "Coach Omar");
    const member = await makeUser("MEMBER", "Nour");
    const other = await makeUser("MEMBER", "Karim");
    await makeMembership(member.id);

    // PAST_BOOKINGS_LIMIT + 2 past classes (bookClass refuses past classes, so insert directly).
    const pastCount = PAST_BOOKINGS_LIMIT + 2;
    const pastClasses = await db
      .insert(gymClasses)
      .values(
        Array.from({ length: pastCount }, (_, i) => {
          const startsAt = new Date(Date.now() - (i + 2) * DAY); // i = 0 is the most recent
          return {
            trainerId: trainer.id,
            title: `Past ${i}`,
            capacity: 10,
            startsAt,
            endsAt: new Date(startsAt.getTime() + HOUR),
          };
        }),
      )
      .returning();
    await db.insert(bookings).values(pastClasses.map((c) => ({ userId: member.id, classId: c.id })));
    // Someone else's past booking must never show up.
    await db.insert(bookings).values({ userId: other.id, classId: pastClasses[0].id });

    const soon = await makeClass(trainer.id, { startsAt: new Date(Date.now() + 3 * HOUR) });
    const later = await makeClass(trainer.id, { startsAt: new Date(Date.now() + 2 * DAY) });
    await bookClass(member, { classId: later.id, idempotencyKey: randomUUID() });
    await bookClass(member, { classId: soon.id, idempotencyKey: randomUUID() });

    const list = await listMemberBookings(member);
    expect(list).toHaveLength(PAST_BOOKINGS_LIMIT + 2);
    const starts = list.map((b) => b.startsAt.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => a - b)); // oldest first overall
    expect(list.slice(-2).map((b) => b.classId)).toEqual([soon.id, later.id]);
    const pastTitles = list.slice(0, PAST_BOOKINGS_LIMIT).map((b) => b.classTitle);
    expect(pastTitles).not.toContain(`Past ${pastCount - 1}`); // the two oldest were dropped
    expect(pastTitles).not.toContain(`Past ${pastCount - 2}`);
    expect(pastTitles).toContain("Past 0");
  });

  it("reports a cancelled class so the UI can stop offering Cancel", async () => {
    const trainer = await makeUser("TRAINER", "Coach Mona");
    const member = await makeUser("MEMBER", "Nour");
    await makeMembership(member.id);
    const cls = await makeClass(trainer.id, { startsAt: new Date(Date.now() + DAY) });
    await bookClass(member, { classId: cls.id, idempotencyKey: randomUUID() });
    await db.update(gymClasses).set({ status: "cancelled" }).where(eq(gymClasses.id, cls.id));

    const [item] = await listMemberBookings(member);
    expect(item).toMatchObject({ status: "booked", classStatus: "cancelled" });
    // A cancelled class also leaves the schedule.
    expect(await listUpcomingClasses(member)).toHaveLength(0);
  });
});

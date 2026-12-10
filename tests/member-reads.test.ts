import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bookClass, cancelBooking, listMemberBookings } from "@/lib/data/bookings";
import { listUpcomingClasses } from "@/lib/data/classes";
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

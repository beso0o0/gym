import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { bookings, memberships } from "@/db/schema";
import { bookClass, cancelBooking, getBooking, listBookings } from "@/lib/actions/bookings";
import { listClassMembers } from "@/lib/actions/classes";
import { cancelMembership, getMembership, listMemberships } from "@/lib/actions/memberships";
import { as, makeClass, makeMembership, makeUser, signedInAs } from "./helpers";

async function twoMembersWithBookings() {
  const trainer = await makeUser("TRAINER");
  const a = await makeUser("MEMBER", "a");
  const b = await makeUser("MEMBER", "b");
  const cls = await makeClass(trainer.id);
  const mA = await makeMembership(a.id);
  const mB = await makeMembership(b.id);
  const jarA = await signedInAs(a);
  const jarB = await signedInAs(b);
  const bookingA = await as(jarA, () => bookClass({ classId: cls.id, idempotencyKey: randomUUID() }));
  const bookingB = await as(jarB, () => bookClass({ classId: cls.id, idempotencyKey: randomUUID() }));
  if (!bookingA.ok || !bookingB.ok) throw new Error("setup failed");
  return { trainer, a, b, cls, jarA, jarB, mA, mB, bookingA: bookingA.data, bookingB: bookingB.data };
}

describe("IDOR: bookings", () => {
  it("member A cannot read member B's booking (404)", async () => {
    const { jarA, bookingB } = await twoMembersWithBookings();
    expect(await as(jarA, () => getBooking({ bookingId: bookingB.id }))).toEqual({ ok: false, error: "NOT_FOUND" });
  });

  it("member A cannot cancel member B's booking (404, booking unchanged)", async () => {
    const { jarA, bookingB } = await twoMembersWithBookings();
    expect(await as(jarA, () => cancelBooking({ bookingId: bookingB.id }))).toEqual({ ok: false, error: "NOT_FOUND" });
    const [row] = await db.select().from(bookings).where(eq(bookings.id, bookingB.id));
    expect(row.status).toBe("booked");
  });

  it("listing returns only the caller's own bookings", async () => {
    const { jarA, a } = await twoMembersWithBookings();
    const res = await as(jarA, listBookings);
    expect(res.ok && res.data.map((b) => b.userId)).toEqual([a.id]);
  });

  it("a trainer cannot see bookings or members of another trainer's class", async () => {
    const { cls, bookingA } = await twoMembersWithBookings();
    const otherTrainer = await makeUser("TRAINER", "other");
    const jar = await signedInAs(otherTrainer);
    expect(await as(jar, () => getBooking({ bookingId: bookingA.id }))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await as(jar, () => listClassMembers({ classId: cls.id }))).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

describe("IDOR: memberships", () => {
  it("member A cannot read or cancel member B's membership (404, unchanged)", async () => {
    const a = await makeUser("MEMBER", "a");
    const b = await makeUser("MEMBER", "b");
    const mB = await makeMembership(b.id);
    const jarA = await signedInAs(a);

    expect(await as(jarA, () => getMembership({ membershipId: mB.id }))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await as(jarA, () => cancelMembership({ membershipId: mB.id }))).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    const [row] = await db.select().from(memberships).where(eq(memberships.id, mB.id));
    expect(row.status).toBe("active");

    const list = await as(jarA, listMemberships);
    expect(list).toEqual({ ok: true, data: [] });
  });

  it("a trainer sees memberships only of members booked into their own classes", async () => {
    const { trainer, mA, mB, jarB, bookingB } = await twoMembersWithBookings();
    const stranger = await makeUser("MEMBER", "stranger");
    const mStranger = await makeMembership(stranger.id);
    const jarT = await signedInAs(trainer);

    expect(await as(jarT, () => getMembership({ membershipId: mA.id }))).toMatchObject({ ok: true });
    expect(await as(jarT, () => getMembership({ membershipId: mStranger.id }))).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });

    // Once B cancels their booking, the trainer loses access to B's membership.
    await as(jarB, () => cancelBooking({ bookingId: bookingB.id }));
    expect(await as(jarT, () => getMembership({ membershipId: mB.id }))).toEqual({ ok: false, error: "NOT_FOUND" });

    const list = await as(jarT, listMemberships);
    expect(list.ok && list.data.map((m) => m.id)).toEqual([mA.id]);
  });
});

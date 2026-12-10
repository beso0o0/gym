import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { bookings, idempotencyKeys } from "@/db/schema";
import { bookClass, cancelBooking } from "@/lib/actions/bookings";
import type { CookieJar } from "./support/next-headers";
import { as, makeClass, makeMembership, makeUser, memberWithPlan, signedInAs } from "./helpers";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const activeBookings = (classId: string) =>
  db.select().from(bookings).where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));

/** Books with a fresh idempotency key unless one is given (a new attempt, not a retry). */
const book = (jar: CookieJar, classId: string, idempotencyKey: string = randomUUID()) =>
  as(jar, () => bookClass({ classId, idempotencyKey }));

async function newClass(opts: Parameters<typeof makeClass>[1] = {}) {
  const trainer = await makeUser("TRAINER");
  return makeClass(trainer.id, opts);
}

describe("booking rules", () => {
  it("rejects a duplicate booking (new attempt, new key)", async () => {
    const cls = await newClass();
    const { jar } = await memberWithPlan();

    expect(await book(jar, cls.id)).toMatchObject({ ok: true });
    expect(await book(jar, cls.id)).toEqual({ ok: false, error: "CONFLICT" });
    expect(await activeBookings(cls.id)).toHaveLength(1);
  });

  it("concurrent double booking by one member with different keys creates exactly one booking", async () => {
    const cls = await newClass();
    const { jar } = await memberWithPlan();

    const results = await Promise.all(Array.from({ length: 5 }, () => book(jar, cls.id)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(4);
    expect(await activeBookings(cls.id)).toHaveLength(1);
  });

  it("respects capacity", async () => {
    const cls = await newClass({ capacity: 1 });
    const first = await memberWithPlan("first");
    const second = await memberWithPlan("second");

    expect(await book(first.jar, cls.id)).toMatchObject({ ok: true });
    expect(await book(second.jar, cls.id)).toEqual({ ok: false, error: "CLASS_FULL" });
  });

  it("stress: 10 members race for the last seat -> exactly 1 booking, 9 CLASS_FULL", async () => {
    const cls = await newClass({ capacity: 1 });
    const members = await Promise.all(Array.from({ length: 10 }, (_, i) => memberWithPlan(`m${i}`)));

    const results = await Promise.all(members.map(({ jar }) => book(jar, cls.id)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "CLASS_FULL")).toHaveLength(9);
    expect(await activeBookings(cls.id)).toHaveLength(1);
  });

  it("cancelling frees the spot, and the member can re-book", async () => {
    const cls = await newClass({ capacity: 1 });
    const a = await memberWithPlan("a");
    const b = await memberWithPlan("b");

    const booked = await book(a.jar, cls.id);
    if (!booked.ok) throw new Error("setup failed");
    expect(await as(a.jar, () => cancelBooking({ bookingId: booked.data.id }))).toMatchObject({
      ok: true,
      data: { status: "cancelled" },
    });
    expect(await book(b.jar, cls.id)).toMatchObject({ ok: true });
    expect(await book(a.jar, cls.id)).toEqual({ ok: false, error: "CLASS_FULL" });
  });

  it.each([
    ["malformed class id", { classId: "1 OR 1=1", idempotencyKey: randomUUID() }],
    ["malformed idempotency key", { classId: randomUUID(), idempotencyKey: "retry-1" }],
    ["missing idempotency key", { classId: randomUUID() }],
    ["extra field (mass assignment)", { classId: randomUUID(), idempotencyKey: randomUUID(), userId: "x" }],
    ["missing id", {}],
  ])("rejects %s", async (_label, input) => {
    const { jar } = await memberWithPlan();
    expect(await as(jar, () => bookClass(input))).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(await db.select().from(idempotencyKeys)).toHaveLength(0);
  });

  it("a well-formed but unknown class id is NOT_FOUND", async () => {
    const { jar } = await memberWithPlan();
    expect(await book(jar, randomUUID())).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

describe("booking: class state", () => {
  it.each([
    ["a cancelled class", { status: "cancelled" as const }],
    ["a class that has already started", { startsAt: new Date(Date.now() - 60_000) }],
  ])("rejects %s", async (_label, opts) => {
    const cls = await newClass(opts);
    const { jar } = await memberWithPlan();
    expect(await book(jar, cls.id)).toEqual({ ok: false, error: "INVALID_STATE" });
    expect(await db.select().from(bookings)).toHaveLength(0);
  });
});

describe("booking: membership gating", () => {
  // Classes start in 1 day; each case lacks a membership covering that moment.
  it.each([
    ["no membership", null],
    ["a membership that expired by date", { startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - 10 * DAY) }],
    ["a membership that ends before the class starts", { startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + HOUR) }],
    ["a cancelled membership", { status: "cancelled" as const }],
    ["an expired-status membership", { status: "expired" as const }],
    ["a membership that starts after the class", { startsAt: new Date(Date.now() + 2 * DAY) }],
  ])("rejects a member with %s", async (_label, membership) => {
    const cls = await newClass();
    const member = await makeUser("MEMBER");
    if (membership) await makeMembership(member.id, membership);

    expect(await book(await signedInAs(member), cls.id)).toEqual({ ok: false, error: "MEMBERSHIP_REQUIRED" });
    expect(await db.select().from(bookings)).toHaveLength(0);
  });

  it("another member's membership does not count", async () => {
    const cls = await newClass();
    const other = await makeUser("MEMBER", "other");
    await makeMembership(other.id);
    const jar = await signedInAs(await makeUser("MEMBER", "me"));
    expect(await book(jar, cls.id)).toEqual({ ok: false, error: "MEMBERSHIP_REQUIRED" });
  });
});

describe("booking: idempotency keys", () => {
  it("10 parallel retries with the same key -> exactly 1 booking, every response has its id", async () => {
    const cls = await newClass();
    const { jar } = await memberWithPlan();
    const key = randomUUID();

    const results = await Promise.all(Array.from({ length: 10 }, () => book(jar, cls.id, key)));

    expect(results.every((r) => r.ok)).toBe(true);
    const ids = new Set(results.map((r) => r.ok && r.data.id));
    expect(ids.size).toBe(1);
    expect(await activeBookings(cls.id)).toHaveLength(1);
    expect(await db.select().from(idempotencyKeys)).toHaveLength(1);
  });

  it("a replay returns the stored booking with real dates", async () => {
    const cls = await newClass();
    const { jar } = await memberWithPlan();
    const key = randomUUID();

    const first = await book(jar, cls.id, key);
    const replay = await book(jar, cls.id, key);
    expect(replay).toEqual(first);
    expect(replay.ok && replay.data.createdAt).toBeInstanceOf(Date);
  });

  it("same key with a different classId -> CONFLICT, nothing written", async () => {
    const c1 = await newClass();
    const c2 = await newClass();
    const { jar } = await memberWithPlan();
    const key = randomUUID();

    expect(await book(jar, c1.id, key)).toMatchObject({ ok: true });
    expect(await book(jar, c2.id, key)).toEqual({ ok: false, error: "CONFLICT" });
    expect(await activeBookings(c2.id)).toHaveLength(0);
    expect(await db.select().from(idempotencyKeys)).toHaveLength(1);
  });

  it("a stored domain error is replayed, even after the class frees up", async () => {
    const cls = await newClass({ capacity: 1 });
    const holder = await memberWithPlan("holder");
    const late = await memberWithPlan("late");
    const key = randomUUID();

    const held = await book(holder.jar, cls.id);
    if (!held.ok) throw new Error("setup failed");
    expect(await book(late.jar, cls.id, key)).toEqual({ ok: false, error: "CLASS_FULL" });

    await as(holder.jar, () => cancelBooking({ bookingId: held.data.id }));
    expect(await book(late.jar, cls.id, key)).toEqual({ ok: false, error: "CLASS_FULL" });
    expect(await book(late.jar, cls.id)).toMatchObject({ ok: true }); // a new attempt uses a new key
  });

  it("keys are scoped per user: another member's key never replays their response", async () => {
    const cls = await newClass();
    const a = await memberWithPlan("a");
    const b = await memberWithPlan("b");
    const key = randomUUID();

    const resA = await book(a.jar, cls.id, key);
    const resB = await book(b.jar, cls.id, key);
    if (!resA.ok || !resB.ok) throw new Error("both should book");
    expect(resB.data.userId).toBe(b.user.id);
    expect(resB.data.id).not.toBe(resA.data.id);
    expect(await activeBookings(cls.id)).toHaveLength(2);
  });
});

describe("cancellation", () => {
  async function bookedClass(startsInMs: number) {
    const cls = await newClass({ startsAt: new Date(Date.now() + startsInMs) });
    const member = await memberWithPlan();
    const res = await book(member.jar, cls.id);
    if (!res.ok) throw new Error("setup failed");
    return { cls, ...member, booking: res.data };
  }

  it("a member can cancel before the cutoff", async () => {
    const { jar, booking } = await bookedClass(3 * HOUR);
    expect(await as(jar, () => cancelBooking({ bookingId: booking.id }))).toMatchObject({
      ok: true,
      data: { id: booking.id, status: "cancelled" },
    });
  });

  it("a member cannot cancel inside the cutoff (booking unchanged)", async () => {
    const { jar, booking } = await bookedClass(HOUR);
    expect(await as(jar, () => cancelBooking({ bookingId: booking.id }))).toEqual({
      ok: false,
      error: "CANCELLATION_CLOSED",
    });
    const [row] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(row.status).toBe("booked");
  });

  it("an admin is not bound by the member cutoff", async () => {
    const { booking } = await bookedClass(HOUR);
    const admin = await signedInAs(await makeUser("ADMIN"));
    expect(await as(admin, () => cancelBooking({ bookingId: booking.id }))).toMatchObject({
      ok: true,
      data: { status: "cancelled" },
    });
  });

  it("cancelling twice is idempotent: ok with the cancelled booking", async () => {
    const { jar, booking } = await bookedClass(DAY);
    const first = await as(jar, () => cancelBooking({ bookingId: booking.id }));
    const second = await as(jar, () => cancelBooking({ bookingId: booking.id }));
    expect(first).toMatchObject({ ok: true, data: { status: "cancelled" } });
    expect(second).toEqual(first);
  });

  it("parallel double cancel: every call ok, one cancelled row", async () => {
    const { jar, booking, cls } = await bookedClass(DAY);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(jar, () => cancelBooking({ bookingId: booking.id }))),
    );
    expect(results.every((r) => r.ok && r.data.status === "cancelled")).toBe(true);
    expect(await activeBookings(cls.id)).toHaveLength(0);
  });
});

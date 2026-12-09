import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { bookings } from "@/db/schema";
import { bookClass, cancelBooking } from "@/lib/actions/bookings";
import { as, makeClass, makeUser, signedInAs } from "./helpers";

const activeBookings = (classId: string) =>
  db.select().from(bookings).where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));

describe("booking rules", () => {
  it("rejects a duplicate booking", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id);
    const jar = await signedInAs(await makeUser("MEMBER"));

    expect(await as(jar, () => bookClass({ classId: cls.id }))).toMatchObject({ ok: true });
    expect(await as(jar, () => bookClass({ classId: cls.id }))).toEqual({ ok: false, error: "CONFLICT" });
    expect(await activeBookings(cls.id)).toHaveLength(1);
  });

  it("concurrent double booking by one member creates exactly one booking", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id);
    const jar = await signedInAs(await makeUser("MEMBER"));

    const results = await Promise.all(Array.from({ length: 5 }, () => as(jar, () => bookClass({ classId: cls.id }))));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.error === "CONFLICT")).toBe(true);
    expect(await activeBookings(cls.id)).toHaveLength(1);
  });

  it("respects capacity", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id, { capacity: 1 });
    const first = await signedInAs(await makeUser("MEMBER", "first"));
    const second = await signedInAs(await makeUser("MEMBER", "second"));

    expect(await as(first, () => bookClass({ classId: cls.id }))).toMatchObject({ ok: true });
    expect(await as(second, () => bookClass({ classId: cls.id }))).toEqual({ ok: false, error: "CLASS_FULL" });
  });

  it("respects capacity under concurrent bookings by different members", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id, { capacity: 2 });
    const jars = await Promise.all(
      Array.from({ length: 6 }, async (_, i) => signedInAs(await makeUser("MEMBER", `m${i}`))),
    );

    const results = await Promise.all(jars.map((jar) => as(jar, () => bookClass({ classId: cls.id }))));

    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok && r.error === "CLASS_FULL")).toHaveLength(4);
    expect(await activeBookings(cls.id)).toHaveLength(2);
  });

  it("cancelling frees the spot, and the member can re-book", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id, { capacity: 1 });
    const a = await signedInAs(await makeUser("MEMBER", "a"));
    const b = await signedInAs(await makeUser("MEMBER", "b"));

    const booked = await as(a, () => bookClass({ classId: cls.id }));
    if (!booked.ok) throw new Error("setup failed");
    expect(await as(a, () => cancelBooking({ bookingId: booked.data.id }))).toMatchObject({
      ok: true,
      data: { status: "cancelled" },
    });
    expect(await as(a, () => cancelBooking({ bookingId: booked.data.id }))).toEqual({
      ok: false,
      error: "INVALID_STATE",
    });
    expect(await as(b, () => bookClass({ classId: cls.id }))).toMatchObject({ ok: true });
    expect(await as(a, () => bookClass({ classId: cls.id }))).toEqual({ ok: false, error: "CLASS_FULL" });
  });

  it("rejects booking a class that has already started", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id, { startsAt: new Date(Date.now() - 60_000) });
    const jar = await signedInAs(await makeUser("MEMBER"));
    expect(await as(jar, () => bookClass({ classId: cls.id }))).toEqual({ ok: false, error: "INVALID_STATE" });
  });

  it.each([
    ["malformed id", { classId: "1 OR 1=1" }],
    ["extra field (mass assignment)", { classId: "00000000-0000-4000-8000-000000000000", userId: "x" }],
    ["missing id", {}],
  ])("rejects %s", async (_label, input) => {
    const jar = await signedInAs(await makeUser("MEMBER"));
    expect(await as(jar, () => bookClass(input))).toMatchObject({ ok: false, error: "INVALID_INPUT" });
  });

  it("a well-formed but unknown class id is NOT_FOUND", async () => {
    const jar = await signedInAs(await makeUser("MEMBER"));
    const res = await as(jar, () => bookClass({ classId: "00000000-0000-4000-8000-000000000000" }));
    expect(res).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { bookings } from "@/db/schema";
import { bookClass } from "@/lib/actions/bookings";
import type { CookieJar } from "./support/next-headers";
import { as, makeClass, makeUser, memberWithPlan } from "./helpers";

const activeBookings = (classId: string) =>
  db.select().from(bookings).where(and(eq(bookings.classId, classId), eq(bookings.status, "booked")));

/** A new attempt: fresh idempotency key each call. */
const book = (jar: CookieJar, classId: string) => as(jar, () => bookClass({ classId, idempotencyKey: randomUUID() }));

describe("concurrent booking: last seat", () => {
  it("two different members race for the last seat -> one booked, one CLASS_FULL, never above capacity", async () => {
    const trainer = await makeUser("TRAINER");

    // One round can pass by luck, so race several independent classes.
    for (let round = 0; round < 15; round++) {
      const cls = await makeClass(trainer.id, { capacity: 2 });

      // 1 of 2 seats already taken by a third member.
      const early = await memberWithPlan("early");
      await db.insert(bookings).values({ userId: early.user.id, classId: cls.id });

      const a = await memberWithPlan("a");
      const b = await memberWithPlan("b");

      const results = await Promise.all([book(a.jar, cls.id), book(b.jar, cls.id)]);

      expect(results.filter((r) => r.ok), `round ${round}`).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.error === "CLASS_FULL"), `round ${round}`).toHaveLength(1);
      expect(await activeBookings(cls.id), `round ${round}`).toHaveLength(2); // = capacity
    }
  });
});

describe("concurrent booking: same member twice", () => {
  it("two simultaneous attempts on a class with free seats -> exactly one booking, the other CONFLICT", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id, { capacity: 2 });
    const { jar, user } = await memberWithPlan();

    const results = await Promise.all([book(jar, cls.id), book(jar, cls.id)]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(1);

    const rows = await activeBookings(cls.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(user.id);
  });
});

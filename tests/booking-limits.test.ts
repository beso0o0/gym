import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pgClient } from "@/db";
import { bookings, gymClasses, idempotencyKeys } from "@/db/schema";
import { bookClass, cancelBooking } from "@/lib/actions/bookings";
import { deleteClass } from "@/lib/actions/classes";
import { freezeMembership, unfreezeMembership } from "@/lib/actions/memberships";
import { MAX_UPCOMING_BOOKINGS } from "@/lib/data/bookings";
import { getRedis } from "@/lib/redis/client";
import {
  BOOKING_RATE_LIMIT,
  BOOKING_RATE_WINDOW_MS,
  bookingRateKey,
  resetMemoryLimiterForTests,
} from "@/lib/redis/rate-limit";
import { formatActionError } from "@/lib/ui/booking-errors";
import { as, makeClass, makeMembership, makeUser, signedInAs } from "./helpers";
import type { CookieJar } from "./support/next-headers";
import { withRedisDown } from "./support/redis";

const HOUR = 3_600_000;
const RATE_LIMITED = { ok: false, error: "RATE_LIMITED" };
const BOOKING_LIMIT = { ok: false, error: "BOOKING_LIMIT" };

const book = (jar: CookieJar, classId: string, idempotencyKey: string = randomUUID()) =>
  as(jar, () => bookClass({ classId, idempotencyKey }));

async function setup(upcoming = 0) {
  const trainer = await makeUser("TRAINER");
  const user = await makeUser("MEMBER");
  const plan = await makeMembership(user.id);
  const booked = await Promise.all(Array.from({ length: upcoming }, () => makeClass(trainer.id)));
  const rows = booked.length
    ? await db.insert(bookings).values(booked.map((c) => ({ userId: user.id, classId: c.id }))).returning()
    : [];
  return { trainer, user, plan, jar: await signedInAs(user), rows };
}

const activeOf = (userId: string) =>
  db.select().from(bookings).where(and(eq(bookings.userId, userId), eq(bookings.status, "booked")));
const storedKeys = async () => (await db.select().from(idempotencyKeys)).length;

/** Runs fn while another connection holds the class row lock. */
async function whileClassLocked<T>(classId: string, fn: () => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.select().from(gymClasses).where(eq(gymClasses.id, classId)).for("update");
    return fn();
  });
}

/** Fails instead of hanging if a call waits on a lock it must not take. */
const promptly = <T>(call: Promise<T>) =>
  Promise.race([call, new Promise<never>((_, no) => setTimeout(() => no(new Error("waited on a lock")), 3_000))]);

beforeEach(() => resetMemoryLimiterForTests());

describe("booking rate limit", () => {
  it("20th attempt allowed, 21st refused before any lock or stored key; other members unaffected; resets", async () => {
    const { trainer, user, jar } = await setup();
    const cls = await makeClass(trainer.id);
    const key = bookingRateKey(user.id);
    await getRedis().set(key, String(BOOKING_RATE_LIMIT - 1), "PX", BOOKING_RATE_WINDOW_MS);
    expect(await book(jar, cls.id)).toMatchObject({ ok: true });

    const next = await makeClass(trainer.id);
    const before = await storedKeys();
    expect(await whileClassLocked(next.id, () => promptly(book(jar, next.id)))).toEqual(RATE_LIMITED);
    expect(await storedKeys()).toBe(before);

    const other = await makeUser("MEMBER", "other");
    await makeMembership(other.id);
    expect(await book(await signedInAs(other), next.id)).toMatchObject({ ok: true });

    expect(await getRedis().pttl(key)).toBeGreaterThan(0);
    await getRedis().pexpire(key, 1);
    await vi.waitFor(async () => expect(await getRedis().exists(key)).toBe(0));
    expect(await book(jar, next.id)).toMatchObject({ ok: true });
  });

  it("replays of a stored attempt still answer while limited, and are not counted", async () => {
    const { trainer, user, jar } = await setup();
    const cls = await makeClass(trainer.id);
    const key = randomUUID();
    const first = await book(jar, cls.id, key);
    expect(first.ok).toBe(true);
    for (let i = 0; i < 3; i++) expect(await book(jar, cls.id, key)).toEqual(first);
    expect(await getRedis().get(bookingRateKey(user.id))).toBe("1");

    await getRedis().set(bookingRateKey(user.id), String(BOOKING_RATE_LIMIT), "PX", BOOKING_RATE_WINDOW_MS);
    expect(await book(jar, cls.id)).toEqual(RATE_LIMITED);
    expect(await book(jar, cls.id, key)).toEqual(first);
  });

  it("Redis down: still limited, counted in memory", async () => {
    const { trainer, jar } = await setup();
    const cls = await makeClass(trainer.id);
    await withRedisDown(async () => {
      const results = await Promise.all(Array.from({ length: BOOKING_RATE_LIMIT + 5 }, () => book(jar, cls.id)));
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.error === "RATE_LIMITED")).toHaveLength(5);
    });
  });
});

describe("booking without a valid plan", () => {
  it("is refused without waiting for the class lock and without storing a key", async () => {
    const { trainer } = await setup();
    const cls = await makeClass(trainer.id);
    const jar = await signedInAs(await makeUser("MEMBER", "no-plan"));
    const res = await whileClassLocked(cls.id, () => promptly(book(jar, cls.id)));
    expect(res).toEqual({ ok: false, error: "MEMBERSHIP_REQUIRED" });
    expect(await storedKeys()).toBe(0);
  });

  it("is checked again under the lock: a plan frozen while the booking waits is refused", async () => {
    const { trainer, plan, user, jar } = await setup();
    const cls = await makeClass(trainer.id);
    const staff = await signedInAs(trainer);

    let pending!: ReturnType<typeof book>;
    await whileClassLocked(cls.id, async () => {
      pending = book(jar, cls.id); // passes the early check, then waits for the class row
      await vi.waitFor(
        async () => {
          const [row] = await pgClient<{ n: number }[]>`
            select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`;
          expect(row.n).toBe(1);
        },
        { timeout: 5_000 },
      );
      expect(await as(staff, () => freezeMembership({ membershipId: plan.id }))).toMatchObject({ ok: true });
    });
    expect(await pending).toEqual({ ok: false, error: "MEMBERSHIP_REQUIRED" });
    expect(await activeOf(user.id)).toHaveLength(0);
  });
});

describe("at most MAX_UPCOMING_BOOKINGS upcoming bookings", () => {
  it("one below the cap, parallel bookings of different classes -> exactly one succeeds", async () => {
    for (let round = 0; round < 5; round++) {
      const { trainer, user, jar } = await setup(MAX_UPCOMING_BOOKINGS - 1);
      const classes = await Promise.all(Array.from({ length: 5 }, () => makeClass(trainer.id)));
      const results = await Promise.all(classes.map((c) => book(jar, c.id)));
      expect(results.filter((r) => r.ok), `round ${round}`).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.error === "BOOKING_LIMIT"), `round ${round}`).toHaveLength(4);
      expect(await activeOf(user.id), `round ${round}`).toHaveLength(MAX_UPCOMING_BOOKINGS);
    }
  });

  it("at the cap: refused; an already booked class still answers CONFLICT; cancelling frees a slot", async () => {
    const { trainer, jar, rows } = await setup(MAX_UPCOMING_BOOKINGS);
    const cls = await makeClass(trainer.id);
    expect(await book(jar, cls.id)).toEqual(BOOKING_LIMIT);
    expect(await book(jar, rows[0].classId)).toEqual({ ok: false, error: "CONFLICT" });
    expect(await as(jar, () => cancelBooking({ bookingId: rows[0].id }))).toMatchObject({ ok: true });
    expect(await book(jar, cls.id)).toMatchObject({ ok: true });
    expect(await book(jar, rows[0].classId)).toEqual(BOOKING_LIMIT); // re-booking counts too
  });

  it("started and cancelled classes do not count", async () => {
    const { trainer, jar, rows } = await setup(MAX_UPCOMING_BOOKINGS + 1);
    const [started, cancelled] = rows;
    const past = new Date(Date.now() - HOUR);
    await db.update(gymClasses).set({ startsAt: past }).where(eq(gymClasses.id, started.classId));
    await db.update(gymClasses).set({ status: "cancelled" }).where(eq(gymClasses.id, cancelled.classId));
    const [a, b] = [await makeClass(trainer.id), await makeClass(trainer.id)];
    expect(await book(jar, a.id)).toMatchObject({ ok: true }); // 4 counted before this one
    expect(await book(jar, b.id)).toEqual(BOOKING_LIMIT);
  });

  it("the message names the real number", () => {
    expect(formatActionError("BOOKING_LIMIT")).toContain(` ${MAX_UPCOMING_BOOKINGS} `);
  });
});

describe("no deadlock with the other flows", () => {
  it("booking, re-booking, cancel, freeze, unfreeze and class delete at once: no unexpected error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let round = 0; round < 8; round++) {
      const { trainer, plan, jar, rows } = await setup(2);
      const staff = await signedInAs(trainer);
      const [x, y] = [await makeClass(trainer.id), await makeClass(trainer.id)];
      const results = await Promise.all([
        book(jar, x.id),
        as(jar, () => cancelBooking({ bookingId: rows[0].id })),
        book(jar, rows[0].classId),
        as(staff, () => freezeMembership({ membershipId: plan.id })),
        book(jar, y.id),
        as(staff, () => deleteClass({ classId: rows[1].classId })),
        as(staff, () => unfreezeMembership({ membershipId: plan.id })),
        book(jar, rows[1].classId),
      ]);
      expect(results.filter((r) => !r.ok && r.error === "INTERNAL"), `round ${round}`).toEqual([]);
    }
    expect(log).not.toHaveBeenCalled(); // Postgres reports a deadlock as an unexpected error
    log.mockRestore();
  });
});

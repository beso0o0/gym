import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, ne } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/cron/refresh-demo/route";
import { db } from "@/db";
import { bookings, gymClasses, memberships, users } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { register } from "@/lib/actions/auth";
import { listAdminMembers } from "@/lib/data/admin";
import { SAMPLE_MEMBERS } from "@/lib/demo/samples";
import { bookClass, MAX_UPCOMING_BOOKINGS } from "@/lib/data/bookings";
import { SCHEDULE_HORIZON_DAYS } from "@/lib/data/classes";
import { refreshDemo } from "@/lib/data/demo-refresh";
import { cancelMembership, freezeMembership, getGateMembershipState } from "@/lib/data/memberships";
import { demoClassesFor } from "@/lib/demo/schedule";
import { SEED_MEMBERSHIP_NOUR_ID, SEED_USER_IDS } from "@/lib/demo/seed-ids";
import { env, parseServerEnv } from "@/lib/env";
import { cairoDateKey, cairoWallTime, formatTime } from "@/lib/ui/dates";
import { anonymous, as, PASSWORD, makeClass, makeMembership, makeUser } from "./helpers";

const DAY = 86_400_000;
const SECRET = "test-only-cron-secret-".padEnd(40, "x");
const OWNER_PASSWORD = randomUUID();
const OLD_PASSWORD = "test-only-old-demo-password";
const DEMO = { email: "nour@gym.local", password: "test-only-new-demo-password" };
const NOUR = SEED_USER_IDS.memberNour;
const nourViewer = { id: NOUR, email: DEMO.email, name: "Nour Adel", role: "MEMBER" as const };

const originalEnv = { ...env };

beforeEach(async () => {
  env.DEMO_ADMIN_EMAIL = undefined;
  env.DEMO_ADMIN_PASSWORD = undefined;
  env.CRON_SECRET = SECRET;
  env.DEMO_LOGIN_EMAIL = undefined;
  env.DEMO_LOGIN_PASSWORD = undefined;
  await db.insert(users).values([
    { id: SEED_USER_IDS.owner, email: "coach.mona@gym.local", name: "Mona Hassan", role: "ADMIN", passwordHash: await hashPassword(OWNER_PASSWORD) },
    { id: NOUR, email: DEMO.email, name: "Nour Adel", role: "MEMBER", passwordHash: await hashPassword(OLD_PASSWORD) },
  ]);
});

afterEach(() => {
  Object.assign(env, originalEnv, {
    DEMO_ADMIN_EMAIL: originalEnv.DEMO_ADMIN_EMAIL,
    DEMO_ADMIN_PASSWORD: originalEnv.DEMO_ADMIN_PASSWORD,
    CRON_SECRET: originalEnv.CRON_SECRET,
    DEMO_LOGIN_EMAIL: originalEnv.DEMO_LOGIN_EMAIL,
    DEMO_LOGIN_PASSWORD: originalEnv.DEMO_LOGIN_PASSWORD,
  });
  vi.restoreAllMocks();
});

async function call(authorization?: string) {
  const res = await GET(
    new Request("http://localhost/api/cron/refresh-demo", { headers: authorization === undefined ? {} : { authorization } }),
  );
  return { status: res.status, body: await res.json(), cacheControl: res.headers.get("cache-control") };
}

/** Everything the job could write to, in a stable order. */
async function databaseState() {
  return {
    users: await db.select().from(users).orderBy(users.id),
    memberships: await db.select().from(memberships).orderBy(memberships.id),
    classes: await db.select().from(gymClasses).orderBy(gymClasses.id),
    bookings: await db.select().from(bookings).orderBy(bookings.id),
  };
}

const upcomingBookingsOfNour = () =>
  db
    .select({ classId: bookings.classId, startsAt: gymClasses.startsAt })
    .from(bookings)
    .innerJoin(gymClasses, eq(bookings.classId, gymClasses.id))
    .where(and(eq(bookings.userId, NOUR), eq(bookings.status, "booked"), gt(gymClasses.startsAt, new Date())));

const passwordHashOf = async (id: string) =>
  (await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, id)))[0].hash;

describe("GET /api/cron/refresh-demo: authentication", () => {
  it("answers 401 and writes nothing for a missing, wrong or malformed secret", async () => {
    const before = await databaseState();
    for (const header of [undefined, "", "Bearer ", SECRET, `Basic ${SECRET}`, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(0, -1)}`, `Bearer ${"x".repeat(5_000)}`]) {
      const res = await call(header);
      expect(res).toEqual({ status: 401, body: { ok: false, error: "UNAUTHENTICATED" }, cacheControl: "no-store" });
    }
    expect(await databaseState()).toEqual(before);
  });

  it("refuses to run when CRON_SECRET is unset", async () => {
    env.CRON_SECRET = undefined;
    const before = await databaseState();
    for (const header of [undefined, "Bearer ", "Bearer undefined", `Bearer ${SECRET}`]) {
      expect((await call(header)).status).toBe(401);
    }
    expect(await databaseState()).toEqual(before);
  });

  it("needs a CRON_SECRET of at least 32 characters, and none is fine", () => {
    const base = { ...process.env, VERCEL_ENV: "" };
    expect(parseServerEnv({ ...base, CRON_SECRET: "" }).CRON_SECRET).toBeUndefined();
    expect(parseServerEnv({ ...base, CRON_SECRET: SECRET }).CRON_SECRET).toBe(SECRET);
    expect(() => parseServerEnv({ ...base, CRON_SECRET: "short-secret" })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("short-secret") }),
    );
  });

  it("runs with the right secret and logs no secret", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    logs.forEach((spy) => spy.mockImplementation(() => {}));
    env.DEMO_LOGIN_EMAIL = DEMO.email;
    env.DEMO_LOGIN_PASSWORD = DEMO.password;
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, classesAdded: expect.any(Number), bookings: 2, passwordUpdated: true });

    env.DEMO_ADMIN_EMAIL = DEMO.email;
    env.DEMO_ADMIN_PASSWORD = OWNER_PASSWORD;
    expect(await call(`Bearer ${SECRET}`)).toMatchObject({ status: 409, body: { ok: false, error: "DEMO_ADMIN_NOT_SEEDED_OWNER" } });

    const output = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
    expect(output).toContain("DEMO_ADMIN_NOT_SEEDED_OWNER");
    for (const secret of [SECRET, DEMO.password, OWNER_PASSWORD, DEMO.email]) expect(output).not.toContain(secret);
  });
});

describe("demo refresh: schedule", () => {
  it("covers every one of the next 28 days with 2-3 of the owner's classes", async () => {
    await refreshDemo(undefined);
    const rows = await db.select().from(gymClasses);
    for (let day = 1; day <= SCHEDULE_HORIZON_DAYS; day++) {
      const key = cairoDateKey(cairoWallTime(day, 12, 0));
      const count = rows.filter((c) => cairoDateKey(c.startsAt) === key).length;
      expect(count, key).toBeGreaterThanOrEqual(2);
      expect(count, key).toBeLessThanOrEqual(3);
    }
    // Still full at the end of the window members see, just before a late next run (25 hours on).
    const last = Math.max(...rows.map((c) => c.startsAt.getTime()));
    expect(cairoDateKey(new Date(last)) >= cairoDateKey(new Date(Date.now() + 25 * 3_600_000 + SCHEDULE_HORIZON_DAYS * DAY))).toBe(true);
    expect(rows.every((c) => c.trainerId === SEED_USER_IDS.owner && c.status === "scheduled")).toBe(true);
  });

  it("adds no duplicates when run twice, in parallel, or the next day", async () => {
    const [a, b] = await Promise.all([refreshDemo(undefined), refreshDemo(undefined)]);
    const first = await db.select().from(gymClasses).orderBy(gymClasses.id);
    expect(a.classesAdded + b.classesAdded).toBe(first.length);

    expect((await refreshDemo(undefined)).classesAdded).toBe(0);
    expect(await db.select().from(gymClasses).orderBy(gymClasses.id)).toEqual(first);
    expect(await upcomingBookingsOfNour()).toHaveLength(2);

    // A day later only the new last day is added.
    const { classesAdded } = await refreshDemo(undefined, new Date(Date.now() + DAY));
    expect(classesAdded).toBeGreaterThanOrEqual(2);
    expect(classesAdded).toBeLessThanOrEqual(3);
    const slots = (await db.select().from(gymClasses)).map((c) => c.startsAt.getTime());
    expect(new Set(slots).size).toBe(slots.length);
  });

  it("never changes a class that already exists, even an edited or cancelled one", async () => {
    await refreshDemo(undefined);
    const [cls] = await db.select().from(gymClasses).limit(1);
    const [edited] = await db
      .update(gymClasses)
      .set({ title: "Edited", capacity: 1, status: "cancelled" })
      .where(eq(gymClasses.id, cls.id))
      .returning();
    await refreshDemo(undefined);
    expect((await db.select().from(gymClasses).where(eq(gymClasses.id, cls.id)))[0]).toEqual(edited);
  });

  it("keeps ids, Cairo times and gaps right all year, across both clock changes", () => {
    const start = new Date("2027-01-01T01:00:00Z");
    const year = demoClassesFor(365, start);
    expect(new Set(year.map((c) => c.id)).size).toBe(year.length);
    for (const [i, c] of year.entries()) {
      expect(c.id).toContain(cairoDateKey(c.startsAt).replaceAll("-", ""));
      expect(formatTime(c.startsAt) >= "07:00" && formatTime(c.startsAt) <= "20:30", c.startsAt.toISOString()).toBe(true);
      if (i > 0) expect(c.startsAt.getTime()).toBeGreaterThanOrEqual(year[i - 1].endsAt.getTime());
    }
    // The same day seen from another run gives the same classes.
    const later = demoClassesFor(10, new Date(start.getTime() + 100 * DAY));
    const byId = new Map(year.map((c) => [c.id, c]));
    for (const c of later) expect(byId.get(c.id)).toEqual(c);
  });
});

describe("demo refresh: seeded member", () => {
  it("resets the plan and leaves 2 bookings, so a visitor can book exactly 3 more", async () => {
    await refreshDemo(undefined);
    // A visitor uses everything up: books to the limit.
    const booked = new Set((await upcomingBookingsOfNour()).map((b) => b.classId));
    const free = (await db.select().from(gymClasses).orderBy(gymClasses.startsAt)).filter((c) => !booked.has(c.id));
    const book = (i: number) => bookClass(nourViewer, { classId: free[i].id, idempotencyKey: randomUUID() });
    for (let i = 0; i < MAX_UPCOMING_BOOKINGS - 2; i++) await book(i);
    await expect(book(MAX_UPCOMING_BOOKINGS - 2)).rejects.toMatchObject({ code: "BOOKING_LIMIT" });

    await refreshDemo(undefined);
    const after = await upcomingBookingsOfNour();
    expect(after).toHaveLength(2);
    // Both are still upcoming when the next daily run is due.
    for (const b of after) expect(b.startsAt.getTime()).toBeGreaterThan(Date.now() + 25 * 3_600_000);
  });

  it("restores the seeded plan after a visitor cancelled it and bought another, or staff froze it", async () => {
    await refreshDemo(undefined);
    await cancelMembership(nourViewer, SEED_MEMBERSHIP_NOUR_ID);
    const bought = await makeMembership(NOUR);
    await refreshDemo(undefined);
    const plan = async () => (await db.select().from(memberships).where(eq(memberships.id, SEED_MEMBERSHIP_NOUR_ID)))[0];
    expect((await plan()).status).toBe("active");
    expect((await plan()).endsAt.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    expect((await db.select().from(memberships).where(eq(memberships.id, bought.id)))[0].status).toBe("expired");

    await freezeMembership(await makeUser("ADMIN"), SEED_MEMBERSHIP_NOUR_ID);
    expect((await getGateMembershipState(NOUR)).state).toBe("frozen"); // now cached in Redis
    await refreshDemo(undefined);
    expect(await plan()).toMatchObject({ status: "active", frozenAt: null, frozenBy: null });
    expect((await getGateMembershipState(NOUR)).state).toBe("active");
  });

  it("never takes a seat from a real member: a full class is skipped", async () => {
    await refreshDemo(undefined);
    const [first] = (await upcomingBookingsOfNour()).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    await db.update(gymClasses).set({ capacity: 1 }).where(eq(gymClasses.id, first.classId));
    await db.delete(bookings).where(eq(bookings.classId, first.classId));
    const real = await makeUser("MEMBER");
    await db.insert(bookings).values({ userId: real.id, classId: first.classId });

    await refreshDemo(undefined);
    const inClass = await db.select().from(bookings).where(eq(bookings.classId, first.classId));
    expect(inClass.map((b) => b.userId)).toEqual([real.id]);
    expect(await upcomingBookingsOfNour()).toHaveLength(2);
  });

  it("leaves real users, their plans, bookings and classes untouched", async () => {
    await refreshDemo(undefined);
    const [member, frozen, trainer] = [await makeUser("MEMBER"), await makeUser("MEMBER"), await makeUser("TRAINER")];
    await makeMembership(member.id);
    await makeMembership(frozen.id, { status: "frozen" });
    const ownClass = await makeClass(trainer.id);
    const [demoClass] = await upcomingBookingsOfNour();
    await db.insert(bookings).values([
      { userId: member.id, classId: ownClass.id },
      { userId: member.id, classId: demoClass.classId },
      { userId: frozen.id, classId: demoClass.classId, status: "cancelled" },
    ]);
    const others = async () => ({
      users: await db.select().from(users).where(ne(users.id, NOUR)).orderBy(users.id),
      memberships: await db.select().from(memberships).where(inArray(memberships.userId, [member.id, frozen.id])).orderBy(memberships.id),
      bookings: await db.select().from(bookings).where(ne(bookings.userId, NOUR)).orderBy(bookings.id),
      classes: await db.select().from(gymClasses).orderBy(gymClasses.id),
    });
    const before = await others();
    await refreshDemo(DEMO);
    expect(await others()).toEqual(before); // includes the owner's password hash
  });
});

describe("demo refresh: login", () => {
  it("sets the configured password, and re-hashes only when it changed", async () => {
    expect((await refreshDemo(DEMO)).passwordUpdated).toBe(true);
    const hash = await passwordHashOf(NOUR);
    expect(await verifyPassword(hash, DEMO.password)).toBe(true);
    expect((await refreshDemo({ ...DEMO, email: "Nour@Gym.local" })).passwordUpdated).toBe(false);
    expect(await passwordHashOf(NOUR)).toBe(hash);
    expect((await refreshDemo(undefined)).passwordUpdated).toBe(false);
    expect(await passwordHashOf(NOUR)).toBe(hash);
  });

  it("allows shared passwords and updates only the seeded admin with the matching email", async () => {
    env.DEMO_ADMIN_EMAIL = (await makeUser("ADMIN")).email;
    env.DEMO_ADMIN_PASSWORD = randomUUID();
    const before = await databaseState();
    await expect(refreshDemo(DEMO)).rejects.toMatchObject({ code: "DEMO_ADMIN_NOT_SEEDED_OWNER" });
    expect(await databaseState()).toEqual(before);
    env.DEMO_ADMIN_EMAIL = "Coach.Mona@gym.local";
    await refreshDemo({ ...DEMO, password: OWNER_PASSWORD });
    expect(await verifyPassword(await passwordHashOf(NOUR), OWNER_PASSWORD)).toBe(true);
    expect(await verifyPassword(await passwordHashOf(SEED_USER_IDS.owner), env.DEMO_ADMIN_PASSWORD)).toBe(true);
    expect((await refreshDemo(undefined)).passwordUpdated).toBe(false);
  });

  it("refuses any account but the seeded MEMBER, writing nothing", async () => {
    const real = await makeUser("MEMBER");
    const before = await databaseState();
    for (const email of [real.email, "coach.mona@gym.local", "nobody@example.test"]) {
      await expect(refreshDemo({ ...DEMO, email })).rejects.toMatchObject({ code: "DEMO_LOGIN_NOT_SEEDED_MEMBER" });
    }
    expect(await databaseState()).toEqual(before);

    // Someone promoted the seeded account: it is no longer a MEMBER, so it must not be published.
    await db.update(users).set({ role: "TRAINER" }).where(eq(users.id, NOUR));
    const promoted = await databaseState();
    await expect(refreshDemo(DEMO)).rejects.toMatchObject({ code: "SEED_ACCOUNTS_MISSING" });
    expect(await databaseState()).toEqual(promoted);
  });
});

describe("public demo admin", () => {
  const mona = { id: SEED_USER_IDS.owner, email: "coach.mona@gym.local", name: "Mona", role: "ADMIN" as const };

  it("lists new signups but limits email visibility and search to seeded members for Mona", async () => {
    const email = "sara.private@gym.local";
    await as(anonymous(), () => register({ name: "New visitor", email, password: PASSWORD }));
    const { rows } = await listAdminMembers(mona, { q: "visitor" });
    expect(rows).toMatchObject([{ name: "New visitor", email: "sa***@gym.local" }]);
    expect((await listAdminMembers(mona, { q: email })).total).toBe(0);
    expect((await listAdminMembers(mona, { q: "private" })).total).toBe(0);
    expect((await listAdminMembers(mona, { q: DEMO.email })).rows[0].email).toBe(DEMO.email);
    const admin = await makeUser("ADMIN");
    expect((await listAdminMembers(admin, { q: email })).rows[0].email).toBe(email);

    const plan = await makeMembership(rows[0].userId);
    expect((await freezeMembership(mona, plan.id)).status).toBe("frozen");
    const nourPlan = await makeMembership(NOUR);
    await expect(freezeMembership(mona, nourPlan.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect((await freezeMembership(admin, nourPlan.id)).status).toBe("frozen");
  });

  it("restores the six samples, their plan states and their public emails", async () => {
    await refreshDemo(undefined);
    const samples = async () => (await listAdminMembers(mona, { q: "sample" })).rows;
    const initial = await samples();
    expect(initial.map((row) => row.state).sort()).toEqual(["active", "active", "active", "expired", "frozen", "none"]);
    for (const member of SAMPLE_MEMBERS) {
      expect(initial).toContainEqual(expect.objectContaining({ userId: member.id, email: member.email }));
      expect(await verifyPassword(await passwordHashOf(member.id), PASSWORD)).toBe(false);
    }
    await freezeMembership(mona, SAMPLE_MEMBERS[0].planId);
    await db.delete(users).where(eq(users.id, SAMPLE_MEMBERS[5].id));
    await refreshDemo(undefined);
    expect((await samples()).map((r) => r.state)).toEqual(initial.map((r) => r.state));
  });

  it("never adopts a registration that already owns a sample email", async () => {
    const real = await makeUser("MEMBER");
    await db.update(users).set({ email: SAMPLE_MEMBERS[0].email }).where(eq(users.id, real.id));
    const plan = await makeMembership(real.id);
    await refreshDemo(undefined);
    expect(await passwordHashOf(real.id)).toBe(real.passwordHash);
    expect(await db.select().from(memberships).where(eq(memberships.userId, real.id))).toEqual([plan]);
  });
});

import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { bookings } from "@/db/schema";
import { AuthError } from "@/lib/auth";
import { DomainError } from "@/lib/data/errors";
import { getTrainerClass, listTrainerClasses, TRAINER_PAST_CLASSES_LIMIT } from "@/lib/data/trainer";
import { makeClass, makeUser } from "./helpers";

const DAY = 86_400_000;

async function book(userId: string, classId: string, status: "booked" | "cancelled" = "booked") {
  await db.insert(bookings).values({ userId, classId, status });
}

async function setup() {
  const mona = await makeUser("TRAINER", "Mona");
  const omar = await makeUser("TRAINER", "Omar");
  const zed = await makeUser("MEMBER", "Zed");
  const amy = await makeUser("MEMBER", "Amy");
  const cid = await makeUser("MEMBER", "Cid");
  const monaClass = await makeClass(mona.id, { capacity: 5 });
  const omarClass = await makeClass(omar.id);
  await book(zed.id, monaClass.id);
  await book(amy.id, monaClass.id);
  await book(cid.id, monaClass.id, "cancelled"); // cancelled: not on the roster, not counted
  await book(cid.id, omarClass.id);
  return { mona, omar, zed, amy, cid, monaClass, omarClass };
}

describe("trainer portal data: own classes only", () => {
  it("lists only the trainer's classes, with booked count and roster names (no emails or ids)", async () => {
    const { mona, zed, amy, monaClass, omarClass } = await setup();

    const { upcoming, past } = await listTrainerClasses(mona);
    expect(past).toEqual([]);
    expect(upcoming.map((c) => c.id)).toEqual([monaClass.id]);
    expect(upcoming[0]).toMatchObject({ bookedCount: 2, capacity: 5, roster: ["Amy", "Zed"] });

    const json = JSON.stringify(upcoming);
    expect(json).not.toContain(omarClass.id);
    for (const m of [zed, amy]) {
      expect(json).not.toContain(m.email);
      expect(json).not.toContain(m.id);
    }
  });

  it("IDOR: another trainer's class id -> NOT_FOUND (same as an unknown id)", async () => {
    const { mona, omar, monaClass, omarClass } = await setup();

    await expect(getTrainerClass(mona, omarClass.id)).rejects.toEqual(new DomainError("NOT_FOUND"));
    await expect(getTrainerClass(omar, monaClass.id)).rejects.toEqual(new DomainError("NOT_FOUND"));
    await expect(getTrainerClass(mona, randomUUID())).rejects.toEqual(new DomainError("NOT_FOUND"));

    expect(await getTrainerClass(mona, monaClass.id)).toMatchObject({ id: monaClass.id, roster: ["Amy", "Zed"] });
  });

  it("forbidden role: a MEMBER viewer is refused by the data layer itself", async () => {
    const { zed, monaClass } = await setup();
    await expect(listTrainerClasses(zed)).rejects.toEqual(new AuthError("FORBIDDEN"));
    await expect(getTrainerClass(zed, monaClass.id)).rejects.toEqual(new AuthError("FORBIDDEN"));
  });

  it("an ADMIN who coaches sees only her own classes; another coach's class -> NOT_FOUND", async () => {
    const { monaClass } = await setup();
    const owner = await makeUser("ADMIN", "Owner");
    const ownClass = await makeClass(owner.id);

    const { upcoming, past } = await listTrainerClasses(owner);
    expect([...upcoming, ...past].map((c) => c.id)).toEqual([ownClass.id]);
    expect((await getTrainerClass(owner, ownClass.id)).id).toBe(ownClass.id);
    await expect(getTrainerClass(owner, monaClass.id)).rejects.toEqual(new DomainError("NOT_FOUND"));
  });

  it("is bounded: next 28 days upcoming (soonest first) + the 20 most recent past (newest first)", async () => {
    const mona = await makeUser("TRAINER", "Mona");
    const now = Date.now();
    for (let i = 1; i <= TRAINER_PAST_CLASSES_LIMIT + 5; i++) {
      await makeClass(mona.id, { startsAt: new Date(now - i * DAY) });
    }
    const soon = await makeClass(mona.id, { startsAt: new Date(now + 2 * DAY) });
    const later = await makeClass(mona.id, { startsAt: new Date(now + 10 * DAY) });
    await makeClass(mona.id, { startsAt: new Date(now + 40 * DAY) }); // beyond the horizon

    const { upcoming, past } = await listTrainerClasses(mona);
    expect(upcoming.map((c) => c.id)).toEqual([soon.id, later.id]);
    expect(past).toHaveLength(TRAINER_PAST_CLASSES_LIMIT);
    const times = past.map((c) => c.startsAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(times[0]).toBeGreaterThan(now - 1.5 * DAY); // the most recent past class is included
  });
});

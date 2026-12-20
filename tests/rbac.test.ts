import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { gymClasses, memberships } from "@/db/schema";
import { bookClass } from "@/lib/actions/bookings";
import { createClass, deleteClass, listClassMembers } from "@/lib/actions/classes";
import { cancelMembership, createMembership } from "@/lib/actions/memberships";
import { anonymous, as, makeClass, makeMembership, makeUser, signedInAs } from "./helpers";

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
const tomorrowEnd = () => new Date(Date.now() + 86_400_000 + 3_600_000).toISOString();

describe("RBAC: forbidden roles", () => {
  it("a member cannot call trainer/admin actions, and nothing is written", async () => {
    const trainer = await makeUser("TRAINER");
    const member = await makeUser("MEMBER");
    const cls = await makeClass(trainer.id);
    const jar = await signedInAs(member);

    const results = await as(jar, async () => [
      await createClass({ title: "Hack", startsAt: tomorrow(), endsAt: tomorrowEnd(), capacity: 5 }),
      await deleteClass({ classId: cls.id }),
      await listClassMembers({ classId: cls.id }),
      await createMembership({ userId: member.id, plan: "free", startsAt: "2026-01-01", endsAt: "2027-01-01" }),
    ]);

    for (const r of results) expect(r).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(await db.select().from(gymClasses)).toHaveLength(1);
    expect(await db.select().from(memberships)).toHaveLength(0);
  });

  it("a trainer cannot grant memberships, book classes, or cancel memberships", async () => {
    const trainer = await makeUser("TRAINER");
    const member = await makeUser("MEMBER");
    const cls = await makeClass(trainer.id);
    const m = await makeMembership(member.id);
    const jar = await signedInAs(trainer);

    expect(
      await as(jar, () =>
        createMembership({ userId: member.id, plan: "x", startsAt: "2026-01-01", endsAt: "2027-01-01" }),
      ),
    ).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(await as(jar, () => bookClass({ classId: cls.id, idempotencyKey: randomUUID() }))).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(await as(jar, () => cancelMembership({ membershipId: m.id }))).toEqual({ ok: false, error: "FORBIDDEN" });
  });

  it("anonymous callers get UNAUTHENTICATED", async () => {
    const trainer = await makeUser("TRAINER");
    const cls = await makeClass(trainer.id);
    const jar = anonymous();
    expect(await as(jar, () => bookClass({ classId: cls.id, idempotencyKey: randomUUID() }))).toEqual({ ok: false, error: "UNAUTHENTICATED" });
    expect(await as(jar, () => deleteClass({ classId: cls.id }))).toEqual({ ok: false, error: "UNAUTHENTICATED" });
  });

  it("the role check runs before input parsing (no validation oracle for forbidden roles)", async () => {
    const member = await makeUser("MEMBER");
    const jar = await signedInAs(member);
    expect(await as(jar, () => deleteClass({ classId: "not-a-uuid" }))).toEqual({ ok: false, error: "FORBIDDEN" });
  });
});

describe("RBAC: trainers manage only their own classes; admins manage all", () => {
  it("a trainer creates classes only for themself", async () => {
    const t1 = await makeUser("TRAINER");
    const t2 = await makeUser("TRAINER");
    const jar = await signedInAs(t1);

    const own = await as(jar, () => createClass({ title: "Yoga", startsAt: tomorrow(), endsAt: tomorrowEnd(), capacity: 5 }));
    expect(own).toMatchObject({ ok: true, data: { trainerId: t1.id } });

    const forOther = await as(jar, () =>
      createClass({ title: "Yoga", startsAt: tomorrow(), endsAt: tomorrowEnd(), capacity: 5, trainerId: t2.id }),
    );
    expect(forOther).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(await db.select().from(gymClasses)).toHaveLength(1);
  });

  it("a trainer cannot delete another trainer's class (404, class kept)", async () => {
    const t1 = await makeUser("TRAINER");
    const t2 = await makeUser("TRAINER");
    const cls = await makeClass(t2.id);

    const res = await as(await signedInAs(t1), () => deleteClass({ classId: cls.id }));
    expect(res).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await db.select().from(gymClasses)).toHaveLength(1);
  });

  it("an admin can delete any class and create classes for a trainer", async () => {
    const admin = await makeUser("ADMIN");
    const trainer = await makeUser("TRAINER");
    const member = await makeUser("MEMBER");
    const cls = await makeClass(trainer.id);
    const jar = await signedInAs(admin);

    expect(await as(jar, () => deleteClass({ classId: cls.id }))).toEqual({ ok: true, data: null });
    expect(
      await as(jar, () => createClass({ title: "HIIT", startsAt: tomorrow(), endsAt: tomorrowEnd(), capacity: 3, trainerId: trainer.id })),
    ).toMatchObject({ ok: true, data: { trainerId: trainer.id } });
    // An admin cannot make a non-staff user (a MEMBER) the class owner.
    expect(
      await as(jar, () => createClass({ title: "HIIT", startsAt: tomorrow(), endsAt: tomorrowEnd(), capacity: 3, trainerId: member.id })),
    ).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

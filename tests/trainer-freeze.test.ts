import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { checkIns, membershipEvents, memberships } from "@/db/schema";
import { createMembership, freezeMembership, renewMembership, unfreezeMembership } from "@/lib/actions/memberships";
import { AuthError } from "@/lib/auth";
import { listAdminMembers, listFreezeDeskMembers } from "@/lib/data/admin";
import { listTrainerClasses } from "@/lib/data/trainer";
import { as, gateTokenFor, makeClass, makeMembership, makeUser, scan, signedInAs } from "./helpers";

const DAY = 86_400_000;

const reload = async (id: string) => (await db.select().from(memberships).where(eq(memberships.id, id)))[0];
const eventsOf = (membershipId: string) =>
  db.select().from(membershipEvents).where(eq(membershipEvents.membershipId, membershipId));

async function trainerAndMember() {
  const trainer = await makeUser("TRAINER", "Mona Hassan");
  const member = await makeUser("MEMBER", "Nour Adel");
  const plan = await makeMembership(member.id);
  return { trainer, trainerJar: await signedInAs(trainer), member, plan };
}

describe("TRAINER freeze desk: freeze / unfreeze with an audit trail", () => {
  it("TRAINER freeze -> frozen, frozen_by = trainer, one event; the next gate scan -> FROZEN", async () => {
    const { trainer, trainerJar, member, plan } = await trainerAndMember();
    // Warm the gate cache with "active" first, so the test proves the freeze invalidates it.
    expect((await scan(trainerJar, { token: gateTokenFor(member.id) })).status).toBe(200);
    await db.delete(checkIns); // clear the check-in so the gate cooldown does not answer instead

    expect(await as(trainerJar, () => freezeMembership({ membershipId: plan.id }))).toMatchObject({
      ok: true,
      data: { status: "frozen", frozenBy: trainer.id },
    });
    const row = await reload(plan.id);
    expect(row).toMatchObject({ status: "frozen", frozenBy: trainer.id });
    expect(row.frozenAt).not.toBeNull();

    const events = await eventsOf(plan.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorId: trainer.id, action: "freeze" });

    const res = await scan(trainerJar, { token: gateTokenFor(member.id) });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ ok: false, error: "FROZEN" });
  });

  it("TRAINER unfreeze -> active, ends_at extended by the frozen time, frozen_by cleared, event written; scan ok", async () => {
    const { trainer, trainerJar, member, plan } = await trainerAndMember();
    await as(trainerJar, () => freezeMembership({ membershipId: plan.id }));
    await db.update(memberships).set({ frozenAt: new Date(Date.now() - 3 * DAY) }).where(eq(memberships.id, plan.id));

    expect(await as(trainerJar, () => unfreezeMembership({ membershipId: plan.id }))).toMatchObject({
      ok: true,
      data: { status: "active", frozenAt: null, frozenBy: null },
    });
    const extendedBy = (await reload(plan.id)).endsAt.getTime() - plan.endsAt.getTime();
    expect(extendedBy).toBeGreaterThanOrEqual(3 * DAY);
    expect(extendedBy).toBeLessThan(3 * DAY + 60_000);

    const events = await eventsOf(plan.id);
    expect(events.map((e) => [e.action, e.actorId])).toEqual(
      expect.arrayContaining([
        ["freeze", trainer.id],
        ["unfreeze", trainer.id],
      ]),
    );
    expect(events).toHaveLength(2);

    expect((await scan(trainerJar, { token: gateTokenFor(member.id) })).status).toBe(200);
  });

  it("an ADMIN freeze is audited the same way", async () => {
    const admin = await makeUser("ADMIN", "Admin");
    const plan = await makeMembership((await makeUser("MEMBER")).id);
    await as(await signedInAs(admin), () => freezeMembership({ membershipId: plan.id }));
    expect((await reload(plan.id)).frozenBy).toBe(admin.id);
    expect(await eventsOf(plan.id)).toMatchObject([{ actorId: admin.id, action: "freeze" }]);
  });

  it("TRAINER renew / add plan -> FORBIDDEN, nothing written", async () => {
    const { trainerJar, member, plan } = await trainerAndMember();
    const newcomer = await makeUser("MEMBER", "Karim");
    const later = new Date(Date.now() + 90 * DAY).toISOString();
    const forbidden = { ok: false, error: "FORBIDDEN" };

    expect(await as(trainerJar, () => renewMembership({ membershipId: plan.id, endsAt: later }))).toEqual(forbidden);
    const start = new Date();
    expect(
      await as(trainerJar, () =>
        createMembership({
          userId: newcomer.id,
          plan: "monthly",
          startsAt: start.toISOString(),
          endsAt: new Date(start.getTime() + 30 * DAY).toISOString(),
        }),
      ),
    ).toEqual(forbidden);

    expect(await reload(plan.id)).toEqual(plan);
    expect(await db.select().from(memberships).where(eq(memberships.userId, newcomer.id))).toHaveLength(0);
    expect(await db.select().from(memberships).where(eq(memberships.userId, member.id))).toHaveLength(1);
    expect(await db.select().from(membershipEvents)).toHaveLength(0);
  });

  it("MEMBER freeze / unfreeze -> FORBIDDEN (own plan and another member's), nothing written", async () => {
    const owner = await makeUser("MEMBER", "owner");
    const own = await makeMembership(owner.id);
    const otherFrozen = await makeMembership((await makeUser("MEMBER", "other")).id, { status: "frozen" });
    const jar = await signedInAs(owner);
    const forbidden = { ok: false, error: "FORBIDDEN" };

    expect(await as(jar, () => freezeMembership({ membershipId: own.id }))).toEqual(forbidden);
    expect(await as(jar, () => unfreezeMembership({ membershipId: otherFrozen.id }))).toEqual(forbidden);
    expect(await reload(own.id)).toEqual(own);
    expect(await reload(otherFrozen.id)).toEqual(otherFrozen);
    expect(await db.select().from(membershipEvents)).toHaveLength(0);
  });

  it("two trainers freeze concurrently -> one transition, one event row, frozen_by = the winner", async () => {
    const plan = await makeMembership((await makeUser("MEMBER")).id);
    const mona = await makeUser("TRAINER", "Mona");
    const omar = await makeUser("TRAINER", "Omar");
    const jars = [await signedInAs(mona), await signedInAs(omar)];

    const results = await Promise.all(
      [...jars, ...jars].map((jar) => as(jar, () => freezeMembership({ membershipId: plan.id }))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "INVALID_STATE")).toHaveLength(3);

    const events = await eventsOf(plan.id);
    expect(events).toHaveLength(1);
    const winner = results.find((r) => r.ok);
    expect(winner?.ok && winner.data.frozenBy).toBe(events[0].actorId);
    expect((await reload(plan.id)).frozenBy).toBe(events[0].actorId);
  });

  it("malformed or extra-field input from a TRAINER -> INVALID_INPUT; frozen_by cannot be supplied", async () => {
    const { trainerJar, plan } = await trainerAndMember();
    for (const input of [
      { membershipId: "1 OR 1=1" },
      {},
      { membershipId: plan.id, frozenBy: randomUUID() },
      { membershipId: plan.id, actorId: randomUUID() },
    ]) {
      expect(await as(trainerJar, () => freezeMembership(input))).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    }
    expect(await as(trainerJar, () => freezeMembership({ membershipId: randomUUID() }))).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    expect(await reload(plan.id)).toEqual(plan);
    expect(await db.select().from(membershipEvents)).toHaveLength(0);
  });

  it("data layer refuses a MEMBER actor even if called directly", async () => {
    const { freezeMembership: freezeData } = await import("@/lib/data/memberships");
    const member = await makeUser("MEMBER");
    const plan = await makeMembership(member.id);
    await expect(freezeData(member, plan.id)).rejects.toBeInstanceOf(AuthError);
    expect(await reload(plan.id)).toEqual(plan);
  });
});

describe("/trainer data: classes, scanner and members desk", () => {
  it("still lists the trainer's own classes and the gate still accepts the trainer's scans", async () => {
    const mona = await makeUser("TRAINER", "Mona");
    const omar = await makeUser("TRAINER", "Omar");
    const monaClass = await makeClass(mona.id);
    await makeClass(omar.id);

    const { upcoming } = await listTrainerClasses(mona);
    expect(upcoming.map((c) => c.id)).toEqual([monaClass.id]);

    const member = await makeUser("MEMBER", "Nour");
    await makeMembership(member.id);
    expect((await scan(await signedInAs(mona), { token: gateTokenFor(member.id) })).status).toBe(200);
  });

  it("members desk: TRAINER searches by name or email; rows carry name, state, end date, no email", async () => {
    const mona = await makeUser("TRAINER", "Mona");
    const nour = await makeUser("MEMBER", "Nour Adel");
    const plan = await makeMembership(nour.id);
    await makeUser("MEMBER", "Karim");

    const byName = await listFreezeDeskMembers(mona, { q: "nour" });
    expect(byName.total).toBe(1);
    expect(byName.rows[0]).toEqual({
      userId: nour.id,
      name: "Nour Adel",
      state: "active",
      membershipId: plan.id,
      endsAt: plan.endsAt,
    });
    expect(JSON.stringify(byName)).not.toContain(nour.email);

    const emailTail = nour.email.split("@")[0].slice(-12);
    expect((await listFreezeDeskMembers(mona, { q: emailTail })).rows.map((r) => r.name)).toEqual(["Nour Adel"]);
    expect((await listFreezeDeskMembers(mona, {})).total).toBe(2);
  });

  it("members desk: MEMBER viewer is refused by the data layer itself", async () => {
    const member = await makeUser("MEMBER");
    await expect(listFreezeDeskMembers(member, {})).rejects.toBeInstanceOf(AuthError);
  });

  it("admin table shows who froze a plan; nothing for active plans", async () => {
    const admin = await makeUser("ADMIN", "Admin");
    const mona = await makeUser("TRAINER", "Mona Hassan");
    const nour = await makeUser("MEMBER", "Nour Adel");
    const plan = await makeMembership(nour.id);
    await makeMembership((await makeUser("MEMBER", "Zed")).id);

    await as(await signedInAs(mona), () => freezeMembership({ membershipId: plan.id }));
    const { rows } = await listAdminMembers(admin, {});
    expect(rows.map((r) => [r.name, r.state, r.frozenByName])).toEqual([
      ["Nour Adel", "frozen", "Mona Hassan"],
      ["Zed", "active", null],
    ]);
  });
});

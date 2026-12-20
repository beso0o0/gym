import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { memberships } from "@/db/schema";
import { freezeMembership, renewMembership, unfreezeMembership } from "@/lib/actions/memberships";
import { as, makeMembership, makeUser, signedInAs } from "./helpers";

const DAY = 24 * 3_600_000;

async function adminJar() {
  return signedInAs(await makeUser("ADMIN"));
}

const reload = async (id: string) => (await db.select().from(memberships).where(eq(memberships.id, id)))[0];

describe("membership freeze / unfreeze / renew", () => {
  it("active -> frozen -> active, extending ends_at by the time spent frozen", async () => {
    const admin = await adminJar();
    const m = await makeMembership((await makeUser("MEMBER")).id);

    expect(await as(admin, () => freezeMembership({ membershipId: m.id }))).toMatchObject({
      ok: true,
      data: { status: "frozen" },
    });
    // Pretend the freeze started 3 days ago.
    await db
      .update(memberships)
      .set({ frozenAt: new Date(Date.now() - 3 * DAY) })
      .where(eq(memberships.id, m.id));

    expect(await as(admin, () => unfreezeMembership({ membershipId: m.id }))).toMatchObject({
      ok: true,
      data: { status: "active", frozenAt: null },
    });
    const after = await reload(m.id);
    const extendedBy = after.endsAt.getTime() - m.endsAt.getTime();
    expect(extendedBy).toBeGreaterThanOrEqual(3 * DAY);
    expect(extendedBy).toBeLessThan(3 * DAY + 60_000);
  });

  it("invalid transitions are INVALID_STATE and change nothing", async () => {
    const admin = await adminJar();
    const memberId = (await makeUser("MEMBER")).id;
    const active = await makeMembership(memberId);
    const cancelled = await makeMembership(memberId, { status: "cancelled" });
    // Another member: one user cannot hold an active and a frozen plan at once (memberships_one_current_per_user).
    const frozen = await makeMembership((await makeUser("MEMBER")).id, { status: "frozen" });
    const later = new Date(Date.now() + 90 * DAY).toISOString();

    const invalid = { ok: false, error: "INVALID_STATE" };
    expect(await as(admin, () => unfreezeMembership({ membershipId: active.id }))).toEqual(invalid);
    expect(await as(admin, () => freezeMembership({ membershipId: cancelled.id }))).toEqual(invalid);
    expect(await as(admin, () => freezeMembership({ membershipId: frozen.id }))).toEqual(invalid);
    expect(await as(admin, () => renewMembership({ membershipId: cancelled.id, endsAt: later }))).toEqual(invalid);
    expect(await as(admin, () => renewMembership({ membershipId: frozen.id, endsAt: later }))).toEqual(invalid);

    expect((await reload(cancelled.id)).status).toBe("cancelled");
    expect((await reload(frozen.id)).status).toBe("frozen");
  });

  it("renew must move ends_at later; an earlier or equal date is rejected", async () => {
    const admin = await adminJar();
    const m = await makeMembership((await makeUser("MEMBER")).id);

    for (const endsAt of [new Date(m.endsAt.getTime() - DAY), m.endsAt, new Date(m.startsAt.getTime() - DAY)]) {
      expect(await as(admin, () => renewMembership({ membershipId: m.id, endsAt: endsAt.toISOString() }))).toEqual({
        ok: false,
        error: "INVALID_STATE",
      });
    }
    expect((await reload(m.id)).endsAt).toEqual(m.endsAt);

    const target = new Date(m.endsAt.getTime() + 30 * DAY);
    expect(await as(admin, () => renewMembership({ membershipId: m.id, endsAt: target.toISOString() }))).toMatchObject({
      ok: true,
    });
    expect((await reload(m.id)).endsAt).toEqual(target);
  });

  it("concurrent freezes produce exactly one transition", async () => {
    const admin = await adminJar();
    const m = await makeMembership((await makeUser("MEMBER")).id);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(admin, () => freezeMembership({ membershipId: m.id }))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "INVALID_STATE")).toHaveLength(4);
  });

  it("MEMBER (even the owner) is FORBIDDEN for freeze/unfreeze/renew; TRAINER for renew; nothing changes", async () => {
    const owner = await makeUser("MEMBER");
    const m = await makeMembership(owner.id);
    const memberJar = await signedInAs(owner);
    const trainerJar = await signedInAs(await makeUser("TRAINER"));
    const later = new Date(Date.now() + 90 * DAY).toISOString();
    const forbidden = { ok: false, error: "FORBIDDEN" };

    expect(await as(memberJar, () => freezeMembership({ membershipId: m.id }))).toEqual(forbidden);
    expect(await as(memberJar, () => unfreezeMembership({ membershipId: m.id }))).toEqual(forbidden);
    for (const jar of [memberJar, trainerJar]) {
      expect(await as(jar, () => renewMembership({ membershipId: m.id, endsAt: later }))).toEqual(forbidden);
    }
    expect(await reload(m.id)).toEqual(m);
  });

  it("unknown id -> NOT_FOUND; malformed input and extra fields -> INVALID_INPUT", async () => {
    const admin = await adminJar();
    const m = await makeMembership((await makeUser("MEMBER")).id);

    expect(await as(admin, () => freezeMembership({ membershipId: randomUUID() }))).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    for (const input of [
      { membershipId: "1 OR 1=1" },
      {},
      { membershipId: m.id, status: "active" },
      { membershipId: m.id, frozenAt: null },
    ]) {
      expect(await as(admin, () => freezeMembership(input))).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    }
    expect(
      await as(admin, () => renewMembership({ membershipId: m.id, endsAt: "not a date" })),
    ).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(
      await as(admin, () => renewMembership({ membershipId: m.id, endsAt: "2099-01-01", userId: randomUUID() })),
    ).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect((await reload(m.id)).status).toBe("active");
  });
});

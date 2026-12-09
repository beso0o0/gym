import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { memberships } from "@/db/schema";
import { cancelMembership, createMembership } from "@/lib/actions/memberships";
import { as, makeMembership, makeUser, signedInAs } from "./helpers";

describe("membership state transitions", () => {
  it("active -> cancelled once; cancelling again is INVALID_STATE", async () => {
    const member = await makeUser("MEMBER");
    const m = await makeMembership(member.id);
    const jar = await signedInAs(member);

    expect(await as(jar, () => cancelMembership({ membershipId: m.id }))).toMatchObject({
      ok: true,
      data: { status: "cancelled" },
    });
    expect(await as(jar, () => cancelMembership({ membershipId: m.id }))).toEqual({
      ok: false,
      error: "INVALID_STATE",
    });
  });

  it("concurrent cancels produce exactly one transition", async () => {
    const member = await makeUser("MEMBER");
    const m = await makeMembership(member.id);
    const jar = await signedInAs(member);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(jar, () => cancelMembership({ membershipId: m.id }))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "INVALID_STATE")).toHaveLength(4);
  });

  it("an admin can cancel any membership", async () => {
    const admin = await makeUser("ADMIN");
    const m = await makeMembership((await makeUser("MEMBER")).id);
    expect(await as(await signedInAs(admin), () => cancelMembership({ membershipId: m.id }))).toMatchObject({
      ok: true,
    });
  });

  it("an admin grants memberships only to MEMBER users, with ends after starts", async () => {
    const admin = await makeUser("ADMIN");
    const member = await makeUser("MEMBER");
    const trainer = await makeUser("TRAINER");
    const jar = await signedInAs(admin);
    const period = { plan: "monthly", startsAt: "2026-01-01", endsAt: "2026-02-01" };

    expect(await as(jar, () => createMembership({ userId: member.id, ...period }))).toMatchObject({
      ok: true,
      data: { userId: member.id, status: "active" },
    });
    expect(await as(jar, () => createMembership({ userId: trainer.id, ...period }))).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    expect(
      await as(jar, () => createMembership({ userId: member.id, plan: "x", startsAt: "2026-02-01", endsAt: "2026-01-01" })),
    ).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(
      await as(jar, () => createMembership({ userId: member.id, ...period, status: "cancelled" })),
    ).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(await db.select().from(memberships)).toHaveLength(1);
  });
});

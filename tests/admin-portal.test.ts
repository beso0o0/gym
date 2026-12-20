import { describe, expect, it } from "vitest";
import { ROLE } from "@/db/schema";
import { login } from "@/lib/actions/auth";
import { AuthError } from "@/lib/auth";
import {
  ADMIN_MEMBERS_PAGE_SIZE,
  adminMembersQuerySchema,
  likeContains,
  listAdminMembers,
  listPaymentsToReview,
} from "@/lib/data/admin";
import { getPortalGate, homePathFor, resolveHomePath } from "@/lib/ui/portal";
import { anonymous, as, makeMembership, makeUser, PASSWORD, signedInAs } from "./helpers";

const DAY = 86_400_000;

describe("admin members list", () => {
  it("reports each MEMBER's state from their most relevant membership; staff are not listed", async () => {
    const admin = await makeUser("ADMIN", "Admin");
    await makeUser("TRAINER", "Coach");
    const now = Date.now();

    const active = await makeUser("MEMBER", "A-active");
    // An old expired plan must not hide the current active one.
    await makeMembership(active.id, { status: "expired", startsAt: new Date(now - 90 * DAY), endsAt: new Date(now - 60 * DAY) });
    const activePlan = await makeMembership(active.id);

    const frozen = await makeUser("MEMBER", "B-frozen");
    await makeMembership(frozen.id, { status: "frozen" });
    const lapsed = await makeUser("MEMBER", "C-lapsed"); // status still 'active' but past its end
    await makeMembership(lapsed.id, { startsAt: new Date(now - 40 * DAY), endsAt: new Date(now - DAY) });
    const expired = await makeUser("MEMBER", "D-expired");
    await makeMembership(expired.id, { status: "expired", startsAt: new Date(now - 40 * DAY), endsAt: new Date(now - DAY) });
    const cancelled = await makeUser("MEMBER", "E-cancelled");
    await makeMembership(cancelled.id, { status: "cancelled" });
    await makeUser("MEMBER", "F-none");

    const { rows, total } = await listAdminMembers(admin, {});
    expect(total).toBe(6);
    expect(rows.map((r) => [r.name, r.state])).toEqual([
      ["A-active", "active"],
      ["B-frozen", "frozen"],
      ["C-lapsed", "expired"],
      ["D-expired", "expired"],
      ["E-cancelled", "cancelled"],
      ["F-none", "none"],
    ]);
    expect(rows[0]).toMatchObject({ membershipId: activePlan.id, plan: "monthly" });
    expect(rows[5]).toMatchObject({ membershipId: null, plan: null, endsAt: null });
  });

  it("searches name or email case-insensitively, with LIKE wildcards matched literally", async () => {
    const admin = await makeUser("ADMIN");
    await makeUser("MEMBER", "Nour Adel");
    await makeUser("MEMBER", "a_b");
    await makeUser("MEMBER", "axb");
    await makeUser("MEMBER", "100% fit");

    expect((await listAdminMembers(admin, { q: "NOUR" })).rows.map((r) => r.name)).toEqual(["Nour Adel"]);
    expect((await listAdminMembers(admin, { q: "a_b" })).rows.map((r) => r.name)).toEqual(["a_b"]);
    expect((await listAdminMembers(admin, { q: "%" })).rows.map((r) => r.name)).toEqual(["100% fit"]);
    expect((await listAdminMembers(admin, { q: "example.test" })).total).toBe(4); // email match
    expect(likeContains("a\\%_")).toBe("%a\\\\\\%\\_%");
  });

  it("paginates 25 per page", async () => {
    const admin = await makeUser("ADMIN");
    for (let i = 0; i < ADMIN_MEMBERS_PAGE_SIZE + 5; i++) await makeUser("MEMBER", `m${String(i).padStart(2, "0")}`);

    const first = await listAdminMembers(admin, { page: 1 });
    const second = await listAdminMembers(admin, { page: 2 });
    expect(first.rows).toHaveLength(ADMIN_MEMBERS_PAGE_SIZE);
    expect(second.rows).toHaveLength(5);
    expect(first.total).toBe(30);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.userId)).size).toBe(30);
  });

  it("validates search params: length, page range, arrays and junk are rejected", () => {
    expect(adminMembersQuerySchema.safeParse({ q: "  nour  ", page: "2", utm: "x" })).toEqual({
      success: true,
      data: { q: "nour", page: 2 },
    });
    for (const bad of [
      { q: "x".repeat(101) },
      { q: ["a", "b"] },
      { page: "0" },
      { page: "1001" },
      { page: "1.5" },
      { page: "abc" },
      { page: ["1", "2"] },
    ]) {
      expect(adminMembersQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it("forbidden roles: MEMBER and TRAINER are refused by the data layer itself", async () => {
    const member = await makeUser("MEMBER");
    const trainer = await makeUser("TRAINER");
    for (const viewer of [member, trainer]) {
      await expect(listAdminMembers(viewer, {})).rejects.toEqual(new AuthError("FORBIDDEN"));
      await expect(listPaymentsToReview(viewer)).rejects.toEqual(new AuthError("FORBIDDEN"));
    }
  });
});

describe("portal gates and role-based routing", () => {
  it("admin portal: anonymous -> redirect to /login, MEMBER and TRAINER -> wrong-role, ADMIN -> ok", async () => {
    const member = await makeUser("MEMBER");
    const trainer = await makeUser("TRAINER");
    const admin = await makeUser("ADMIN");

    const anon = await as(anonymous(), () => getPortalGate(ROLE.ADMIN)).catch((e: unknown) => e);
    expect(String((anon as { digest?: string }).digest)).toContain("/login");

    for (const user of [member, trainer]) {
      expect(await as(await signedInAs(user), () => getPortalGate(ROLE.ADMIN))).toMatchObject({ status: "wrong-role" });
    }
    expect(await as(await signedInAs(admin), () => getPortalGate(ROLE.ADMIN))).toMatchObject({ status: "ok" });
    // And the trainer portal refuses admins and members.
    expect(await as(await signedInAs(admin), () => getPortalGate(ROLE.TRAINER))).toMatchObject({ status: "wrong-role" });
    expect(await as(await signedInAs(member), () => getPortalGate(ROLE.TRAINER))).toMatchObject({ status: "wrong-role" });
  });

  it("after login each role lands on its own portal; signed out -> /login", async () => {
    expect(await as(anonymous(), resolveHomePath)).toBe("/login");

    for (const [role, home] of [
      ["MEMBER", "/dashboard"],
      ["TRAINER", "/trainer"],
      ["ADMIN", "/admin"],
    ] as const) {
      const user = await makeUser(role);
      expect(homePathFor(user)).toBe(home);

      const jar = anonymous();
      const res = await as(jar, () => login({ email: user.email, password: PASSWORD }));
      expect(res.ok).toBe(true);
      expect(await as(jar, resolveHomePath)).toBe(home);
    }
  });
});

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { gymClasses, memberships, payments } from "@/db/schema";
import { createClass } from "@/lib/actions/classes";
import { createMembership, freezeMembership, renewMembership } from "@/lib/actions/memberships";
import { AuthError, STAFF_ROLES } from "@/lib/auth";
import { listAdminMembers, listPaymentsToReview } from "@/lib/data/admin";
import { loadStaffPage } from "@/lib/data/staff";
import { getPortalGate } from "@/lib/ui/portal";
import nextConfig from "../next.config";
import { as, makeClass, makeMembership, makeUser, signedInAs } from "./helpers";

const DAY = 86_400_000;

/** A paid renewal that was not applied: what "Payments to review" lists. */
async function flaggedPayment(userId: string, membershipId: string) {
  await db.insert(payments).values({
    userId,
    membershipId,
    idempotencyKey: randomUUID(),
    stripeCheckoutSessionId: `cs_test_${randomUUID()}`,
    amount: 50000,
    currency: "egp",
    periodDays: 30,
    status: "paid",
    checkoutUrl: "https://checkout.example.test/session",
    expiresAt: new Date(Date.now() + DAY),
    reviewReason: "membership_frozen",
  });
}

async function gym() {
  const mona = await makeUser("ADMIN", "Mona Hassan"); // owner and coach
  const omar = await makeUser("TRAINER", "Omar");
  const nour = await makeUser("MEMBER", "Nour Adel");
  const plan = await makeMembership(nour.id);
  const monaClass = await makeClass(mona.id);
  const omarClass = await makeClass(omar.id);
  return { mona, omar, nour, plan, monaClass, omarClass };
}

describe("/staff for the owner (ADMIN who coaches)", () => {
  it("own classes only, the full members table with 'Frozen by', and payments to review", async () => {
    const { mona, omar, nour, plan, monaClass } = await gym();
    await as(await signedInAs(omar), () => freezeMembership({ membershipId: plan.id }));
    await flaggedPayment(nour.id, plan.id);

    const data = await loadStaffPage(mona, {});
    expect([...data.classes.upcoming, ...data.classes.past].map((c) => c.id)).toEqual([monaClass.id]);
    expect(data.members.mode).toBe("admin");
    expect(data.members.rows).toEqual([
      expect.objectContaining({ name: "Nour Adel", email: nour.email, plan: "monthly", state: "frozen", frozenByName: "Omar" }),
    ]);
    expect(data.paymentsToReview).toEqual([expect.objectContaining({ memberName: "Nour Adel", reviewReason: "membership_frozen" })]);
  });

  it("can renew and add a plan", async () => {
    const { mona, plan } = await gym();
    const jar = await signedInAs(mona);
    const target = new Date(plan.endsAt.getTime() + 30 * DAY);
    expect(await as(jar, () => renewMembership({ membershipId: plan.id, endsAt: target.toISOString() }))).toMatchObject({
      ok: true,
      data: { endsAt: target },
    });

    const karim = await makeUser("MEMBER", "Karim");
    const start = new Date();
    expect(
      await as(jar, () =>
        createMembership({
          userId: karim.id,
          plan: "monthly",
          startsAt: start.toISOString(),
          endsAt: new Date(start.getTime() + 30 * DAY).toISOString(),
        }),
      ),
    ).toMatchObject({ ok: true, data: { userId: karim.id, status: "active" } });
  });

  it("can create a class with herself as the trainer; a MEMBER as trainer -> NOT_FOUND", async () => {
    const { mona, nour } = await gym();
    const jar = await signedInAs(mona);
    const startsAt = new Date(Date.now() + 2 * DAY);
    const input = { title: "Owner HIIT", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(), capacity: 8 };

    const res = await as(jar, () => createClass({ ...input, trainerId: mona.id }));
    expect(res).toMatchObject({ ok: true, data: { trainerId: mona.id } });
    expect(await as(jar, () => createClass({ ...input, trainerId: nour.id }))).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await db.select().from(gymClasses).where(eq(gymClasses.title, "Owner HIIT"))).toHaveLength(1);
  });
});

describe("/staff for a TRAINER", () => {
  it("own classes and the freeze desk only: no email, plan, 'Frozen by' or payments", async () => {
    const { omar, nour, plan, omarClass } = await gym();
    await flaggedPayment(nour.id, plan.id);

    const data = await loadStaffPage(omar, {});
    expect([...data.classes.upcoming, ...data.classes.past].map((c) => c.id)).toEqual([omarClass.id]);
    expect(data.members.mode).toBe("desk");
    expect(data.members.rows).toEqual([
      { userId: nour.id, name: "Nour Adel", state: "active", membershipId: plan.id, endsAt: plan.endsAt },
    ]);
    expect(data.paymentsToReview).toBeNull();
    expect(JSON.stringify(data)).not.toContain(nour.email);
  });

  it("renew / add plan -> FORBIDDEN and nothing written; admin data functions refuse a TRAINER", async () => {
    const { omar, plan } = await gym();
    const jar = await signedInAs(omar);
    const karim = await makeUser("MEMBER", "Karim");
    const start = new Date();
    const forbidden = { ok: false, error: "FORBIDDEN" };

    expect(
      await as(jar, () => renewMembership({ membershipId: plan.id, endsAt: new Date(plan.endsAt.getTime() + 30 * DAY).toISOString() })),
    ).toEqual(forbidden);
    expect(
      await as(jar, () =>
        createMembership({ userId: karim.id, plan: "monthly", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 30 * DAY).toISOString() }),
      ),
    ).toEqual(forbidden);
    expect((await db.select().from(memberships).where(eq(memberships.id, plan.id)))[0]).toEqual(plan);
    expect(await db.select().from(memberships).where(eq(memberships.userId, karim.id))).toHaveLength(0);

    await expect(listAdminMembers(omar, {})).rejects.toEqual(new AuthError("FORBIDDEN"));
    await expect(listPaymentsToReview(omar)).rejects.toEqual(new AuthError("FORBIDDEN"));
  });
});

describe("/staff for a MEMBER", () => {
  it("the staff gate shows wrong-role and the page loader refuses", async () => {
    const { nour } = await gym();
    expect(await as(await signedInAs(nour), () => getPortalGate(...STAFF_ROLES))).toMatchObject({ status: "wrong-role" });
    await expect(loadStaffPage(nour, {})).rejects.toEqual(new AuthError("FORBIDDEN"));
  });
});

describe("old portal URLs redirect to /staff", () => {
  it("/admin, /trainer and their sub-routes -> /staff (307); class detail -> /staff/classes/:id", async () => {
    const rules = await nextConfig.redirects!();
    // Next.js uses the first matching rule; this mirrors that for literal paths and :param / :path* segments.
    const resolve = (path: string) => {
      for (const r of rules) {
        const pattern = new RegExp(
          `^${r.source.replace(/\/:(\w+)\*/g, "(?:/(?<$1>.*))?").replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`,
          "i",
        );
        const m = pattern.exec(path);
        if (m) {
          const dest = r.destination.replace(/:(\w+)/g, (_, k: string) => m.groups?.[k] ?? "");
          return { destination: dest, permanent: r.permanent };
        }
      }
      return null;
    };

    for (const path of ["/admin", "/admin/anything", "/trainer", "/trainer/settings"]) {
      expect(resolve(path)).toEqual({ destination: "/staff", permanent: false });
    }
    expect(resolve("/trainer/classes/abc-123")).toEqual({ destination: "/staff/classes/abc-123", permanent: false });
    expect(resolve("/staff")).toBeNull();
    expect(resolve("/staff/classes/abc-123")).toBeNull();
  });
});

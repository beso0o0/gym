import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { memberships, payments } from "@/db/schema";
import { createMembership, renewMembership } from "@/lib/actions/memberships";
import { startPurchaseCheckout, startRenewalCheckout } from "@/lib/actions/payments";
import { listPaymentsToReview } from "@/lib/data/admin";
import { pgErrorCode, PG_UNIQUE_VIOLATION } from "@/lib/data/errors";
import { getGateMembershipState } from "@/lib/data/memberships";
import { RENEWAL_PERIOD_DAYS } from "@/lib/payments/config";
import { setStripeForTests } from "@/lib/payments/stripe";
import { as, makeMembership, makeUser, signedInAs } from "./helpers";
import { checkoutEvent, fakeStripe, postWebhook } from "./support/stripe";

const DAY = 86_400_000;
/** DB now() and the test clock differ by milliseconds; allow a little slack. */
const SLACK = 60_000;

afterEach(() => {
  setStripeForTests(undefined);
  vi.restoreAllMocks();
});

function useFakeStripe(opts?: Parameters<typeof fakeStripe>[0]) {
  const fake = fakeStripe(opts);
  setStripeForTests(fake.gateway);
  return fake;
}

const plansOf = (userId: string) => db.select().from(memberships).where(eq(memberships.userId, userId));
const paymentsOf = (userId: string) => db.select().from(payments).where(eq(payments.userId, userId));
const currentPlansOf = async (userId: string) =>
  (await plansOf(userId)).filter((m) => m.status === "active" || m.status === "frozen");

/** A MEMBER with no plan and a pending purchase created through the real action. */
async function pendingPurchase(name = "karim") {
  const user = await makeUser("MEMBER", name);
  const jar = await signedInAs(user);
  const res = await as(jar, () => startPurchaseCheckout({ idempotencyKey: randomUUID() }));
  if (!res.ok) throw new Error(`purchase checkout failed: ${res.error}`);
  const [payment] = await paymentsOf(user.id);
  return { user, jar, payment, url: res.data.url };
}

const paidEvent = (sessionId: string) => checkoutEvent("checkout.session.completed", { id: sessionId });

describe("purchase checkout (member buys a first plan)", () => {
  it("no plan -> one purchase checkout; a second click (new key) gets the same URL, same key replays", async () => {
    const stripe = useFakeStripe();
    const user = await makeUser("MEMBER", "karim");
    const jar = await signedInAs(user);
    const key = randomUUID();

    const first = await as(jar, () => startPurchaseCheckout({ idempotencyKey: key }));
    expect(first.ok).toBe(true);
    const second = await as(jar, () => startPurchaseCheckout({ idempotencyKey: randomUUID() }));
    const replay = await as(jar, () => startPurchaseCheckout({ idempotencyKey: key }));
    expect(first.ok && second.ok && replay.ok).toBe(true);
    if (!first.ok || !second.ok || !replay.ok) return;
    expect(second.data.url).toBe(first.data.url);
    expect(replay.data.url).toBe(first.data.url);
    expect(stripe.calls).toHaveLength(1);

    const [params, options] = stripe.calls[0];
    expect(options.idempotencyKey).toBe(`purchase:${user.id}:${key}`);
    expect(params.metadata).toEqual({ app: "gym", purpose: "membership_purchase" });
    expect(params.client_reference_id).toBe(user.id);

    const rows = await paymentsOf(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "purchase",
      membershipId: null,
      status: "pending",
      periodDays: RENEWAL_PERIOD_DAYS,
    });
    expect(await plansOf(user.id)).toHaveLength(0); // nothing granted before payment
  });

  it("five concurrent attempts with different keys -> one proceeds, four CONFLICT; one pending row, one Stripe call", async () => {
    const stripe = useFakeStripe({ delayMs: 100 });
    const user = await makeUser("MEMBER");
    const jar = await signedInAs(user);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(jar, () => startPurchaseCheckout({ idempotencyKey: randomUUID() }))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(4);
    expect(stripe.calls).toHaveLength(1);
    expect(await paymentsOf(user.id)).toHaveLength(1);
  });

  it("a cancelled plan -> purchase allowed", async () => {
    useFakeStripe();
    const user = await makeUser("MEMBER");
    await makeMembership(user.id, { status: "cancelled" });
    const res = await as(await signedInAs(user), () => startPurchaseCheckout({ idempotencyKey: randomUUID() }));
    expect(res.ok).toBe(true);
  });

  it("active, frozen, expired or lapsed plan -> INVALID_STATE with zero Stripe calls", async () => {
    const stripe = useFakeStripe();
    const past = { startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) };
    const cases: Array<Parameters<typeof makeMembership>[1]> = [
      {}, // active
      { status: "frozen" },
      { status: "expired", ...past },
      past, // lapsed: status still 'active', end passed -> renew instead
    ];
    for (const opts of cases) {
      const user = await makeUser("MEMBER");
      await makeMembership(user.id, opts);
      const res = await as(await signedInAs(user), () => startPurchaseCheckout({ idempotencyKey: randomUUID() }));
      expect(res).toEqual({ ok: false, error: "INVALID_STATE" });
    }
    expect(stripe.calls).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
  });

  it("TRAINER and ADMIN -> FORBIDDEN; extra input fields -> INVALID_INPUT; nothing sent to Stripe", async () => {
    const stripe = useFakeStripe();
    for (const role of ["TRAINER", "ADMIN"] as const) {
      const jar = await signedInAs(await makeUser(role));
      expect(await as(jar, () => startPurchaseCheckout({ idempotencyKey: randomUUID() }))).toEqual({
        ok: false,
        error: "FORBIDDEN",
      });
    }
    const member = await makeUser("MEMBER");
    const victim = await makeUser("MEMBER");
    const res = await as(await signedInAs(member), () =>
      startPurchaseCheckout({ idempotencyKey: randomUUID(), userId: victim.id, amount: 1 }),
    );
    expect(res).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(stripe.calls).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
  });
});

describe("purchase webhook: creates the plan exactly once", () => {
  it("paid event -> one active monthly plan from now for RENEWAL_PERIOD_DAYS; gate sees it at once", async () => {
    useFakeStripe();
    const { user, payment } = await pendingPurchase();
    // Warm the gate cache with "none" so a missing invalidation would show.
    expect(await getGateMembershipState(user.id)).toEqual({ state: "none" });

    expect((await postWebhook(paidEvent(payment.stripeCheckoutSessionId))).status).toBe(200);

    const plans = await plansOf(user.id);
    expect(plans).toHaveLength(1);
    const [plan] = plans;
    expect(plan).toMatchObject({ status: "active", plan: "monthly" });
    expect(Math.abs(plan.startsAt.getTime() - Date.now())).toBeLessThan(SLACK);
    expect(plan.endsAt.getTime() - plan.startsAt.getTime()).toBe(RENEWAL_PERIOD_DAYS * DAY);

    const [paid] = await paymentsOf(user.id);
    expect(paid).toMatchObject({ status: "paid", membershipId: plan.id, reviewReason: null });
    expect(paid.appliedAt).not.toBeNull();
    expect(await getGateMembershipState(user.id)).toMatchObject({ state: "active" });
  });

  it("the same event twice, and completed + async_succeeded concurrently -> still one plan", async () => {
    useFakeStripe();
    const { user, payment } = await pendingPurchase();
    const sessionId = payment.stripeCheckoutSessionId;
    const event = paidEvent(sessionId);

    const results = await Promise.all([
      postWebhook(event),
      postWebhook(event),
      postWebhook(checkoutEvent("checkout.session.async_payment_succeeded", { id: sessionId })),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await postWebhook(event)).status).toBe(200); // a later redelivery
    expect(await plansOf(user.id)).toHaveLength(1);
  });
});

describe("conflicts between purchase, admin assign and renewal", () => {
  it("admin assigned a plan before the purchase webhook -> paid, not created, flagged already_has_membership", async () => {
    useFakeStripe();
    const { user, payment } = await pendingPurchase();
    const admin = await makeUser("ADMIN");
    const adminJar = await signedInAs(admin);
    const start = new Date();
    const assigned = await as(adminJar, () =>
      createMembership({ userId: user.id, plan: "monthly", startsAt: start, endsAt: new Date(start.getTime() + 30 * DAY) }),
    );
    expect(assigned.ok).toBe(true);

    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await postWebhook(paidEvent(payment.stripeCheckoutSessionId))).status).toBe(200);

    expect(await plansOf(user.id)).toHaveLength(1); // only the admin's
    const [flagged] = await paymentsOf(user.id);
    expect(flagged).toMatchObject({ status: "paid", reviewReason: "already_has_membership", membershipId: null });
    expect(flagged.appliedAt).toBeNull();
    expect((await listPaymentsToReview(admin)).map((p) => p.reviewReason)).toEqual(["already_has_membership"]);
  });

  it("admin assign and the purchase webhook at the same moment -> exactly one current plan", async () => {
    useFakeStripe();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { user, payment } = await pendingPurchase();
    const adminJar = await signedInAs(await makeUser("ADMIN"));
    const start = new Date();

    const [assigned, hook] = await Promise.all([
      as(adminJar, () =>
        createMembership({ userId: user.id, plan: "monthly", startsAt: start, endsAt: new Date(start.getTime() + 30 * DAY) }),
      ),
      postWebhook(paidEvent(payment.stripeCheckoutSessionId)),
    ]);
    expect(hook.status).toBe(200);
    expect(await currentPlansOf(user.id)).toHaveLength(1);
    const [p] = await paymentsOf(user.id);
    // Whoever lost: the admin got CONFLICT, or the payment was flagged.
    if (assigned.ok) expect(p).toMatchObject({ status: "paid", reviewReason: "already_has_membership" });
    else expect(assigned).toEqual({ ok: false, error: "CONFLICT" });
  });

  it("renewal paid on an old expired plan after an admin added a new one -> flagged, not a 500", async () => {
    useFakeStripe();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = await makeUser("MEMBER");
    const old = await makeMembership(user.id, {
      status: "expired",
      startsAt: new Date(Date.now() - 40 * DAY),
      endsAt: new Date(Date.now() - DAY),
    });
    const renew = await as(await signedInAs(user), () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
    expect(renew.ok).toBe(true);

    const start = new Date();
    const adminJar = await signedInAs(await makeUser("ADMIN"));
    expect(
      await as(adminJar, () =>
        createMembership({ userId: user.id, plan: "monthly", startsAt: start, endsAt: new Date(start.getTime() + 30 * DAY) }),
      ),
    ).toMatchObject({ ok: true });

    const [renewal] = await paymentsOf(user.id);
    expect((await postWebhook(paidEvent(renewal.stripeCheckoutSessionId))).status).toBe(200);
    const [after] = await paymentsOf(user.id);
    expect(after).toMatchObject({ status: "paid", reviewReason: "already_has_membership" });
    const [oldAfter] = await db.select().from(memberships).where(eq(memberships.id, old.id));
    expect(oldAfter).toEqual(old); // not reactivated or extended
    expect(await currentPlansOf(user.id)).toHaveLength(1);
  });
});

describe("admin 'Add plan' (createMembership)", () => {
  const period = () => {
    const start = new Date();
    return { plan: "monthly", startsAt: start, endsAt: new Date(start.getTime() + 30 * DAY) };
  };

  it("works for none and cancelled; for a lapsed plan the old row becomes expired", async () => {
    const jar = await signedInAs(await makeUser("ADMIN"));

    const none = await makeUser("MEMBER");
    expect(await as(jar, () => createMembership({ userId: none.id, ...period() }))).toMatchObject({ ok: true });

    const cancelled = await makeUser("MEMBER");
    await makeMembership(cancelled.id, { status: "cancelled" });
    expect(await as(jar, () => createMembership({ userId: cancelled.id, ...period() }))).toMatchObject({ ok: true });

    const lapsed = await makeUser("MEMBER");
    const old = await makeMembership(lapsed.id, { startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) });
    const res = await as(jar, () => createMembership({ userId: lapsed.id, ...period() }));
    expect(res).toMatchObject({ ok: true, data: { status: "active" } });
    const [oldAfter] = await db.select().from(memberships).where(eq(memberships.id, old.id));
    expect(oldAfter).toEqual({ ...old, status: "expired" }); // only the status changed
    expect(await currentPlansOf(lapsed.id)).toHaveLength(1);
  });

  it("an active or frozen plan exists -> CONFLICT, nothing inserted", async () => {
    const jar = await signedInAs(await makeUser("ADMIN"));
    for (const status of ["active", "frozen"] as const) {
      const member = await makeUser("MEMBER");
      const existing = await makeMembership(member.id, { status });
      expect(await as(jar, () => createMembership({ userId: member.id, ...period() }))).toEqual({
        ok: false,
        error: "CONFLICT",
      });
      expect(await plansOf(member.id)).toEqual([existing]);
    }
  });

  it("two admins adding a plan at the same moment -> exactly one, the other CONFLICT", async () => {
    const member = await makeUser("MEMBER");
    const [a, b] = [await signedInAs(await makeUser("ADMIN")), await signedInAs(await makeUser("ADMIN"))];
    const results = await Promise.all([
      as(a, () => createMembership({ userId: member.id, ...period() })),
      as(b, () => createMembership({ userId: member.id, ...period() })),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(1);
    expect(await plansOf(member.id)).toHaveLength(1);
  });

  it("MEMBER (for self or another member) and TRAINER -> FORBIDDEN; nothing written", async () => {
    const member = await makeUser("MEMBER");
    const other = await makeUser("MEMBER");
    const jars = [await signedInAs(member), await signedInAs(await makeUser("TRAINER"))];
    for (const jar of jars) {
      for (const target of [member, other]) {
        expect(await as(jar, () => createMembership({ userId: target.id, ...period() }))).toEqual({
          ok: false,
          error: "FORBIDDEN",
        });
      }
    }
    expect(await db.select().from(memberships)).toHaveLength(0);
  });

  it("admin renew of an old expired plan while another plan is current -> CONFLICT, nothing changed", async () => {
    const jar = await signedInAs(await makeUser("ADMIN"));
    const member = await makeUser("MEMBER");
    const old = await makeMembership(member.id, {
      status: "expired",
      startsAt: new Date(Date.now() - 40 * DAY),
      endsAt: new Date(Date.now() - DAY),
    });
    await makeMembership(member.id);
    const res = await as(jar, () =>
      renewMembership({ membershipId: old.id, endsAt: new Date(Date.now() + 60 * DAY).toISOString() }),
    );
    expect(res).toEqual({ ok: false, error: "CONFLICT" });
    const [oldAfter] = await db.select().from(memberships).where(eq(memberships.id, old.id));
    expect(oldAfter).toEqual(old);
  });
});

describe("database: at most one current plan per user", () => {
  it("a second active, or active + frozen, for one user is rejected by the unique index", async () => {
    const member = await makeUser("MEMBER");
    await makeMembership(member.id);
    for (const status of ["active", "frozen"] as const) {
      const error = await makeMembership(member.id, { status }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(pgErrorCode(error)).toBe(PG_UNIQUE_VIOLATION);
    }
    // Non-current plans next to the current one are fine.
    await makeMembership(member.id, { status: "expired", startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) });
    await makeMembership(member.id, { status: "cancelled" });
    const rows = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, member.id)));
    expect(rows.map((r) => r.status).sort()).toEqual(["active", "cancelled", "expired"]);
  });
});

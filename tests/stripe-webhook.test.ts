import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { memberships, payments, stripeEvents } from "@/db/schema";
import { startRenewalCheckout } from "@/lib/actions/payments";
import { listPaymentsToReview } from "@/lib/data/admin";
import { freezeMembership, getGateMembershipState } from "@/lib/data/memberships";
import { setStripeForTests } from "@/lib/payments/stripe";
import { readMembershipCache } from "@/lib/redis/membership-cache";
import { as, makeMembership, makeUser, signedInAs } from "./helpers";
import { checkoutEvent, fakeStripe, postWebhook } from "./support/stripe";

const DAY = 86_400_000;
/** DB now() and the test clock differ by milliseconds; allow a little slack. */
const SLACK = 60_000;

beforeEach(() => {
  setStripeForTests(fakeStripe().gateway);
});
afterEach(() => {
  setStripeForTests(undefined);
});

/**
 * A member with a plan and a pending renewal payment created through the real action.
 * By default the plan ends in 2 days, inside the renewal window.
 */
async function pendingRenewal(planOpts: Parameters<typeof makeMembership>[1] = {}) {
  const user = await makeUser("MEMBER", "nour");
  const plan = await makeMembership(user.id, { endsAt: new Date(Date.now() + 2 * DAY), ...planOpts });
  const res = await as(await signedInAs(user), () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
  if (!res.ok) throw new Error(`checkout failed: ${res.error}`);
  const [payment] = await db.select().from(payments).where(eq(payments.userId, user.id));
  return { user, plan, payment };
}

async function membership(id: string) {
  const [row] = await db.select().from(memberships).where(eq(memberships.id, id));
  return row;
}
async function payment(id: string) {
  const [row] = await db.select().from(payments).where(eq(payments.id, id));
  return row;
}

describe("POST /api/stripe/webhook: signature and scope", () => {
  it("invalid, missing or wrong-secret signature -> 400, nothing written", async () => {
    const { plan, payment: p } = await pendingRenewal();
    const event = checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId });

    expect((await postWebhook(event, { signature: null })).status).toBe(400);
    expect((await postWebhook(event, { signature: "t=1,v1=deadbeef" })).status).toBe(400);
    expect((await postWebhook(event, { secret: "wh" + "sec_" + "o".repeat(24) })).status).toBe(400);
    // Body changed after signing (e.g. amount tampered): the signature no longer matches.
    const signedFor = JSON.stringify(event);
    const { default: Stripe } = await import("stripe");
    const { env } = await import("@/lib/env");
    const sig = Stripe.webhooks.generateTestHeaderString({ payload: signedFor, secret: env.STRIPE_WEBHOOK_SECRET });
    expect((await postWebhook(signedFor.replace('"paid"', '"paid" '), { signature: sig })).status).toBe(400);

    expect(await db.select().from(stripeEvents)).toHaveLength(0);
    expect(await payment(p.id)).toMatchObject({ status: "pending", appliedAt: null });
    expect((await membership(plan.id)).endsAt).toEqual(plan.endsAt);
  });

  it("a session that is not ours (shared sandbox) -> 200, nothing written", async () => {
    await pendingRenewal();
    const res = await postWebhook(checkoutEvent("checkout.session.completed", { id: "cs_test_other_project" }));
    expect(res.status).toBe(200);
    expect(await db.select().from(stripeEvents)).toHaveLength(0);
    expect(await db.select().from(payments).where(eq(payments.status, "paid"))).toHaveLength(0);
  });

  it("a validly signed livemode event outside production -> 400, nothing written", async () => {
    const { plan, payment: p } = await pendingRenewal();
    const event = { ...checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId }), livemode: true };

    const res = await postWebhook(event);
    expect(res).toEqual({ status: 400, body: { error: "LIVEMODE_REJECTED" } });
    expect(await db.select().from(stripeEvents)).toHaveLength(0);
    expect(await payment(p.id)).toMatchObject({ status: "pending", appliedAt: null });
    expect((await membership(plan.id)).endsAt).toEqual(plan.endsAt);
  });

  it("an event type we do not handle -> 200, nothing written", async () => {
    const res = await postWebhook({ ...checkoutEvent("checkout.session.completed", { id: "cs_x" }), type: "invoice.paid" });
    expect(res.status).toBe(200);
    expect(await db.select().from(stripeEvents)).toHaveLength(0);
  });
});

describe("POST /api/stripe/webhook: extending the membership exactly once", () => {
  it("checkout.session.completed (paid) extends ends_at by period_days from max(now, ends_at)", async () => {
    const endsAt = new Date(Date.now() + 2 * DAY);
    const { user, plan, payment: p } = await pendingRenewal({ endsAt });

    const event = checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId, payment_intent: "pi_test_123" });
    expect((await postWebhook(event)).status).toBe(200);

    const after = await membership(plan.id);
    expect(after.endsAt.getTime()).toBe(endsAt.getTime() + p.periodDays * DAY);
    expect(after.status).toBe("active");
    expect(await payment(p.id)).toMatchObject({ status: "paid", stripePaymentIntentId: "pi_test_123", reviewReason: null });
    expect((await payment(p.id)).appliedAt).not.toBeNull();
    expect(after.userId).toBe(user.id);
  });

  it("an expired plan restarts from now, and becomes active again", async () => {
    const now = Date.now();
    const { plan, payment: p } = await pendingRenewal({
      status: "expired",
      startsAt: new Date(now - 40 * DAY),
      endsAt: new Date(now - 5 * DAY),
    });
    await postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId }));

    const after = await membership(plan.id);
    expect(after.status).toBe("active");
    expect(Math.abs(after.endsAt.getTime() - (now + p.periodDays * DAY))).toBeLessThan(SLACK);
  });

  it("the same event delivered twice, concurrently -> extended exactly once", async () => {
    const { plan, payment: p } = await pendingRenewal();
    const event = checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId });

    const results = await Promise.all([postWebhook(event), postWebhook(event), postWebhook(event)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);

    expect((await membership(plan.id)).endsAt.getTime()).toBe(plan.endsAt.getTime() + p.periodDays * DAY);
    expect(await db.select().from(stripeEvents)).toHaveLength(1);

    // A later resend (`stripe events resend`) is also a no-op.
    await postWebhook(event);
    expect((await membership(plan.id)).endsAt.getTime()).toBe(plan.endsAt.getTime() + p.periodDays * DAY);
  });

  it("two different events for the same session, concurrently -> extended once", async () => {
    const { plan, payment: p } = await pendingRenewal();
    await Promise.all([
      postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId })),
      postWebhook(checkoutEvent("checkout.session.async_payment_succeeded", { id: p.stripeCheckoutSessionId })),
    ]);
    expect((await membership(plan.id)).endsAt.getTime()).toBe(plan.endsAt.getTime() + p.periodDays * DAY);
    expect(await db.select().from(stripeEvents)).toHaveLength(2);
  });

  it("completed but unpaid (delayed method) waits; async_payment_succeeded then applies", async () => {
    const { plan, payment: p } = await pendingRenewal();
    await postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId, payment_status: "unpaid" }));
    expect(await payment(p.id)).toMatchObject({ status: "pending", appliedAt: null });
    expect((await membership(plan.id)).endsAt).toEqual(plan.endsAt);

    await postWebhook(checkoutEvent("checkout.session.async_payment_succeeded", { id: p.stripeCheckoutSessionId }));
    expect((await payment(p.id)).status).toBe("paid");
    expect((await membership(plan.id)).endsAt.getTime()).toBe(plan.endsAt.getTime() + p.periodDays * DAY);
  });

  it("expired / failed checkouts close the payment without extending", async () => {
    const { plan, payment: p } = await pendingRenewal();
    await postWebhook(checkoutEvent("checkout.session.expired", { id: p.stripeCheckoutSessionId, payment_status: "unpaid" }));
    expect((await payment(p.id)).status).toBe("expired");
    expect((await membership(plan.id)).endsAt).toEqual(plan.endsAt);
  });

  it("invalidates the gate's membership cache after commit", async () => {
    const { user, payment: p } = await pendingRenewal();
    await getGateMembershipState(user.id); // fills the cache
    expect((await readMembershipCache(user.id)).value).not.toBeNull();

    await postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId }));
    expect((await readMembershipCache(user.id)).value).toBeNull();
  });
});

describe("POST /api/stripe/webhook: payments that must not be applied", () => {
  it("membership frozen after checkout -> payment recorded as paid, NOT applied, flagged for admin", async () => {
    const { plan, payment: p } = await pendingRenewal();
    await freezeMembership(await makeUser("ADMIN"), plan.id);
    const frozen = await membership(plan.id);

    expect((await postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId }))).status).toBe(200);

    expect(await payment(p.id)).toMatchObject({ status: "paid", appliedAt: null, reviewReason: "membership_frozen" });
    expect(await membership(plan.id)).toMatchObject({ status: "frozen", endsAt: frozen.endsAt });

    const admin = await makeUser("ADMIN");
    expect(await listPaymentsToReview(admin)).toMatchObject([{ id: p.id, reviewReason: "membership_frozen" }]);

    // A second event for the same session does not apply it either (an admin handles it).
    await postWebhook(checkoutEvent("checkout.session.async_payment_succeeded", { id: p.stripeCheckoutSessionId }));
    expect((await membership(plan.id)).endsAt).toEqual(frozen.endsAt);
  });

  it("two checkouts for one membership, both paid -> extended once; the other flagged already_renewed", async () => {
    // Checkout A is opened; it passes Stripe's expiry locally, so checkout B (another key) is opened.
    // The member pays both before either webhook lands.
    const { user, plan, payment: a } = await pendingRenewal();
    await db.update(payments).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(payments.id, a.id));
    const second = await as(await signedInAs(user), () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
    expect(second.ok).toBe(true);
    const [b] = await db.select().from(payments).where(eq(payments.status, "pending"));
    expect(b.id).not.toBe(a.id);

    const results = await Promise.all([
      postWebhook(checkoutEvent("checkout.session.completed", { id: a.stripeCheckoutSessionId })),
      postWebhook(checkoutEvent("checkout.session.completed", { id: b.stripeCheckoutSessionId })),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);

    expect((await membership(plan.id)).endsAt.getTime()).toBe(plan.endsAt.getTime() + a.periodDays * DAY);
    const rows = [await payment(a.id), await payment(b.id)];
    expect(rows.every((r) => r.status === "paid")).toBe(true);
    const applied = rows.filter((r) => r.appliedAt !== null);
    const flagged = rows.filter((r) => r.reviewReason === "already_renewed");
    expect(applied).toHaveLength(1);
    expect(flagged).toHaveLength(1);
    expect(flagged[0].appliedAt).toBeNull();

    const admin = await makeUser("ADMIN");
    expect(await listPaymentsToReview(admin)).toMatchObject([{ id: flagged[0].id, reviewReason: "already_renewed" }]);
  });

  it("plan renewed by staff after checkout (window closed) -> flagged already_renewed, not extended", async () => {
    const { plan, payment: p } = await pendingRenewal();
    const renewedTo = new Date(Date.now() + 40 * DAY);
    await db.update(memberships).set({ endsAt: renewedTo }).where(eq(memberships.id, plan.id));

    await postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId }));
    expect(await payment(p.id)).toMatchObject({ status: "paid", appliedAt: null, reviewReason: "already_renewed" });
    expect((await membership(plan.id)).endsAt).toEqual(renewedTo);
  });

  it("charged amount differs from the recorded one -> flagged, not applied", async () => {
    const { plan, payment: p } = await pendingRenewal();
    await postWebhook(checkoutEvent("checkout.session.completed", { id: p.stripeCheckoutSessionId, amount_total: 1 }));
    expect(await payment(p.id)).toMatchObject({ status: "paid", appliedAt: null, reviewReason: "amount_mismatch" });
    expect((await membership(plan.id)).endsAt).toEqual(plan.endsAt);
  });
});

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { payments } from "@/db/schema";
import { eq } from "drizzle-orm";
import { startRenewalCheckout } from "@/lib/actions/payments";
import { env } from "@/lib/env";
import { RENEWAL_PERIOD_DAYS } from "@/lib/payments/config";
import { RENEWAL_WINDOW_DAYS, renewalWindow } from "@/lib/payments/renewal-window";
import { setStripeForTests } from "@/lib/payments/stripe";
import { anonymous, as, makeMembership, makeUser, memberInRenewalWindow, signedInAs } from "./helpers";
import { FAKE_AMOUNT, FAKE_CURRENCY, fakeStripe } from "./support/stripe";

const DAY = 86_400_000;

afterEach(() => {
  setStripeForTests(undefined);
});

function useFakeStripe(opts?: Parameters<typeof fakeStripe>[0]) {
  const fake = fakeStripe(opts);
  setStripeForTests(fake.gateway);
  return fake;
}

describe("startRenewalCheckout: duplicate-payment prevention", () => {
  it("double-click: the same key twice, concurrently -> one proceeds, the other CONFLICT at once; retry replays", async () => {
    const stripe = useFakeStripe({ delayMs: 150 });
    const { jar } = await memberInRenewalWindow("nour");
    const idempotencyKey = randomUUID();

    const [a, b] = await Promise.all([
      as(jar, () => startRenewalCheckout({ idempotencyKey })),
      as(jar, () => startRenewalCheckout({ idempotencyKey })),
    ]);
    // The per-user try lock: the loser does not queue behind the Stripe call.
    const winner = [a, b].find((r) => r.ok);
    expect([a, b].filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(1);
    expect(stripe.calls).toHaveLength(1);
    expect(await db.select().from(payments)).toHaveLength(1);

    // A later retry with the same key replays the stored checkout, without calling Stripe.
    const retry = await as(jar, () => startRenewalCheckout({ idempotencyKey }));
    expect(retry.ok && winner?.ok && retry.data.url === winner.data.url).toBe(true);
    expect(stripe.calls).toHaveLength(1);
  });

  it("stores the payment from server-side values; Stripe gets the env price and a user-scoped idempotency key", async () => {
    const stripe = useFakeStripe();
    const { user, jar } = await memberInRenewalWindow("nour");
    const idempotencyKey = randomUUID();

    const res = await as(jar, () => startRenewalCheckout({ idempotencyKey }));
    expect(res.ok).toBe(true);

    const [params, options] = stripe.calls[0];
    expect(params.mode).toBe("payment");
    expect(params.line_items).toEqual([{ price: env.STRIPE_PRICE_ID, quantity: 1 }]);
    expect(params.success_url).toBe("http://localhost/membership?checkout=success");
    expect(options.idempotencyKey).toBe(`renewal:${user.id}:${idempotencyKey}`);

    const [row] = await db.select().from(payments);
    expect(row).toMatchObject({
      userId: user.id,
      idempotencyKey,
      amount: FAKE_AMOUNT,
      currency: FAKE_CURRENCY,
      periodDays: RENEWAL_PERIOD_DAYS,
      status: "pending",
      appliedAt: null,
      reviewReason: null,
    });
  });

  it("a Stripe failure writes nothing; retrying the same key then succeeds", async () => {
    const stripe = useFakeStripe({ failTimes: 1 });
    const { jar } = await memberInRenewalWindow();
    const idempotencyKey = randomUUID();

    expect(await as(jar, () => startRenewalCheckout({ idempotencyKey }))).toEqual({ ok: false, error: "INTERNAL" });
    expect(await db.select().from(payments)).toHaveLength(0);

    expect((await as(jar, () => startRenewalCheckout({ idempotencyKey }))).ok).toBe(true);
    expect(stripe.calls).toHaveLength(2);
    expect(await db.select().from(payments)).toHaveLength(1);
  });
});

describe("startRenewalCheckout: input, authorization and IDOR", () => {
  it("rejects client-supplied price, amount or membership id; nothing is called or written", async () => {
    const stripe = useFakeStripe();
    const { jar } = await memberInRenewalWindow();
    const idempotencyKey = randomUUID();

    for (const extra of [
      { price: "price_cheap" },
      { amount: 1 },
      { membershipId: randomUUID() },
      { periodDays: 3650 },
      { userId: randomUUID() },
    ]) {
      const res = await as(jar, () => startRenewalCheckout({ idempotencyKey, ...extra }));
      expect(res).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    }
    for (const bad of [{}, { idempotencyKey: "not-a-uuid" }, null, "x", { idempotencyKey: 42 }]) {
      expect(await as(jar, () => startRenewalCheckout(bad))).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    }
    expect(stripe.calls).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
  });

  it("IDOR: a member cannot renew another member's membership, and keys never cross users", async () => {
    const stripe = useFakeStripe();
    const alice = await makeUser("MEMBER", "alice");
    const alicePlan = await makeMembership(alice.id, { endsAt: new Date(Date.now() + 2 * DAY) });
    const bob = await makeUser("MEMBER", "bob");
    const bobPlan = await makeMembership(bob.id, { endsAt: new Date(Date.now() + 2 * DAY) });
    const aliceJar = await signedInAs(alice);
    const bobJar = await signedInAs(bob);

    // Naming Bob's membership is rejected outright.
    expect(
      await as(aliceJar, () => startRenewalCheckout({ idempotencyKey: randomUUID(), membershipId: bobPlan.id })),
    ).toMatchObject({ ok: false, error: "INVALID_INPUT" });

    // The same key used by both: two separate payments, each for the caller's own membership.
    const sharedKey = randomUUID();
    const a = await as(aliceJar, () => startRenewalCheckout({ idempotencyKey: sharedKey }));
    const b = await as(bobJar, () => startRenewalCheckout({ idempotencyKey: sharedKey }));
    expect(a.ok && b.ok && a.data.url !== b.data.url).toBe(true);

    const rows = await db.select().from(payments);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.userId === alice.id)?.membershipId).toBe(alicePlan.id);
    expect(rows.find((r) => r.userId === bob.id)?.membershipId).toBe(bobPlan.id);
    expect(stripe.calls.map(([, o]) => o.idempotencyKey).sort()).toEqual(
      [`renewal:${alice.id}:${sharedKey}`, `renewal:${bob.id}:${sharedKey}`].sort(),
    );
  });

  it("forbidden roles: anonymous -> UNAUTHENTICATED, TRAINER and ADMIN -> FORBIDDEN; no Stripe call", async () => {
    const stripe = useFakeStripe();
    const idempotencyKey = randomUUID();
    expect(await as(anonymous(), () => startRenewalCheckout({ idempotencyKey }))).toEqual({
      ok: false,
      error: "UNAUTHENTICATED",
    });
    for (const role of ["TRAINER", "ADMIN"] as const) {
      const staff = await makeUser(role);
      expect(await as(await signedInAs(staff), () => startRenewalCheckout({ idempotencyKey }))).toEqual({
        ok: false,
        error: "FORBIDDEN",
      });
    }
    expect(stripe.calls).toHaveLength(0);
  });

  it("only an active or expired latest plan can be renewed: frozen, cancelled or none -> INVALID_STATE", async () => {
    const stripe = useFakeStripe();
    for (const status of ["frozen", "cancelled", null] as const) {
      const member = await makeUser("MEMBER", `m-${status}`);
      if (status) await makeMembership(member.id, { status });
      const res = await as(await signedInAs(member), () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
      expect(res).toEqual({ ok: false, error: "INVALID_STATE" });
    }
    const lapsed = await makeUser("MEMBER", "m-expired");
    await makeMembership(lapsed.id, { status: "expired", startsAt: new Date(Date.now() - 40 * 86_400_000), endsAt: new Date(Date.now() - 86_400_000) });
    expect((await as(await signedInAs(lapsed), () => startRenewalCheckout({ idempotencyKey: randomUUID() }))).ok).toBe(true);
    expect(stripe.calls).toHaveLength(1);
  });
});

describe("renewal window: last RENEWAL_WINDOW_DAYS days of the plan, or expired", () => {
  it("rule: closed until ends_at - 3 days (reports when it opens), open from then on and once expired", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    const endsIn = (days: number) => new Date(now.getTime() + days * DAY);
    expect(RENEWAL_WINDOW_DAYS).toBe(3);
    expect(renewalWindow({ status: "active", endsAt: endsIn(4) }, now)).toEqual({ open: false, opensAt: endsIn(1) });
    expect(renewalWindow({ status: "active", endsAt: new Date(endsIn(3).getTime() + 1) }, now).open).toBe(false);
    expect(renewalWindow({ status: "active", endsAt: endsIn(3) }, now)).toEqual({ open: true });
    expect(renewalWindow({ status: "active", endsAt: endsIn(-1) }, now)).toEqual({ open: true });
    expect(renewalWindow({ status: "expired", endsAt: endsIn(30) }, now)).toEqual({ open: true });
  });

  it("4+ days left -> RENEWAL_NOT_OPEN: no Stripe call, no payment row", async () => {
    const stripe = useFakeStripe();
    for (const daysLeft of [4, 8, 30]) {
      const { jar } = await memberInRenewalWindow(`early-${daysLeft}`, daysLeft);
      expect(await as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }))).toEqual({
        ok: false,
        error: "RENEWAL_NOT_OPEN",
      });
    }
    expect(stripe.calls).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
  });

  it("exactly 3 days left -> allowed; expired -> allowed", async () => {
    const stripe = useFakeStripe();
    const { jar } = await memberInRenewalWindow("three", 3);
    expect((await as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }))).ok).toBe(true);

    const lapsed = await makeUser("MEMBER", "lapsed");
    await makeMembership(lapsed.id, { status: "expired", startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) });
    expect((await as(await signedInAs(lapsed), () => startRenewalCheckout({ idempotencyKey: randomUUID() }))).ok).toBe(true);

    expect(stripe.calls).toHaveLength(2);
    expect(await db.select().from(payments)).toHaveLength(2);
  });
});

describe("one open checkout per membership", () => {
  it("different keys, concurrently -> one proceeds, the others CONFLICT: one Stripe call, one pending row", async () => {
    const stripe = useFakeStripe({ delayMs: 150 });
    const { jar } = await memberInRenewalWindow("nour");

    const results = await Promise.all(
      [randomUUID(), randomUUID(), randomUUID()].map((idempotencyKey) => as(jar, () => startRenewalCheckout({ idempotencyKey }))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(2);
    expect(stripe.calls).toHaveLength(1);
    expect(await db.select().from(payments)).toHaveLength(1);

    // Afterwards any new key gets the open checkout's URL.
    const later = await as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
    const winner = results.find((r) => r.ok);
    expect(later.ok && winner?.ok && later.data.url === winner.data.url).toBe(true);
    expect(stripe.calls).toHaveLength(1);
  });

  it("a pending checkout past Stripe's expiry no longer blocks: it is closed and a new one created", async () => {
    const stripe = useFakeStripe();
    const { jar } = await memberInRenewalWindow("nour");
    const first = await as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
    await db.update(payments).set({ expiresAt: new Date(Date.now() - 1000) });

    const second = await as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }));
    expect(first.ok && second.ok && first.data.url !== second.data.url).toBe(true);
    expect(stripe.calls).toHaveLength(2);
    expect(await db.select().from(payments).where(eq(payments.status, "pending"))).toHaveLength(1);
    expect(await db.select().from(payments).where(eq(payments.status, "expired"))).toHaveLength(1);
  });
});

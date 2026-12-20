import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pgClient } from "@/db";
import { payments } from "@/db/schema";
import { startPurchaseCheckout, startRenewalCheckout } from "@/lib/actions/payments";
import { setStripeForTests } from "@/lib/payments/stripe";
import { getRedis } from "@/lib/redis/client";
import { CHECKOUT_RATE_LIMIT, checkoutRateKey } from "@/lib/redis/rate-limit";
import { as, memberInRenewalWindow } from "./helpers";
import { withRedisDown } from "./support/redis";
import { fakeStripe } from "./support/stripe";
import type { CookieJar } from "./support/next-headers";

const RATE_LIMITED = { ok: false, error: "RATE_LIMITED" };

afterEach(() => {
  setStripeForTests(undefined);
});

function useFakeStripe() {
  const fake = fakeStripe();
  setStripeForTests(fake.gateway);
  return fake;
}

/**
 * One new-key renewal attempt that really creates a Stripe session and a row: the previous pending
 * checkout is closed first, so the one-open-checkout rule does not short-circuit it.
 */
async function freshAttempt(jar: CookieJar, idempotencyKey = randomUUID()) {
  await db.update(payments).set({ status: "expired" }).where(eq(payments.status, "pending"));
  return as(jar, () => startRenewalCheckout({ idempotencyKey }));
}

async function attemptsUpToLimit(jar: CookieJar, already = 0) {
  for (let i = already; i < CHECKOUT_RATE_LIMIT; i++) {
    const res = await freshAttempt(jar);
    expect(res.ok, `attempt ${i + 1} should be allowed`).toBe(true);
  }
}

const rowCount = async () => (await db.select({ id: payments.id }).from(payments)).length;

describe("checkout rate limit (Redis)", () => {
  it("6th attempt in the window -> RATE_LIMITED: no Stripe call, no row; purchase shares the limit", async () => {
    const stripe = useFakeStripe();
    const { jar } = await memberInRenewalWindow("nour");

    await attemptsUpToLimit(jar);
    expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT);
    expect(await rowCount()).toBe(CHECKOUT_RATE_LIMIT);

    expect(await freshAttempt(jar)).toEqual(RATE_LIMITED);
    // Checked before the purchase state checks, which would otherwise answer INVALID_STATE.
    expect(await as(jar, () => startPurchaseCheckout({ idempotencyKey: randomUUID() }))).toEqual(RATE_LIMITED);

    expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT);
    expect(await rowCount()).toBe(CHECKOUT_RATE_LIMIT);
  });

  it("replays of the same key return the stored URL and do not count against the limit", async () => {
    const stripe = useFakeStripe();
    const { jar } = await memberInRenewalWindow("nour");
    const key = randomUUID();

    const first = await as(jar, () => startRenewalCheckout({ idempotencyKey: key }));
    expect(first.ok).toBe(true);
    for (let i = 0; i < 10; i++) {
      const replay = await as(jar, () => startRenewalCheckout({ idempotencyKey: key }));
      expect(replay.ok && first.ok && replay.data.url === first.data.url).toBe(true);
    }
    expect(stripe.calls).toHaveLength(1);

    await attemptsUpToLimit(jar, 1);
    expect(await freshAttempt(jar)).toEqual(RATE_LIMITED);
    expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT);

    // Still replayable while limited: the stored URL comes back.
    await db.update(payments).set({ status: "pending" }).where(eq(payments.idempotencyKey, key));
    const late = await as(jar, () => startRenewalCheckout({ idempotencyKey: key }));
    expect(late.ok && first.ok && late.data.url === first.data.url).toBe(true);
  });

  it("the window resets after it expires", async () => {
    const stripe = useFakeStripe();
    const { user, jar } = await memberInRenewalWindow("nour");

    await attemptsUpToLimit(jar);
    expect(await freshAttempt(jar)).toEqual(RATE_LIMITED);

    const key = checkoutRateKey(user.id);
    expect(await getRedis().pttl(key)).toBeGreaterThan(0); // the counter always has a TTL
    await getRedis().pexpire(key, 1);
    for (let i = 0; i < 50 && (await getRedis().exists(key)); i++) await new Promise((r) => setTimeout(r, 10));
    expect(await getRedis().exists(key)).toBe(0);

    expect((await freshAttempt(jar)).ok).toBe(true);
    expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT + 1);
  });
});

describe("checkout rate limit (Redis down -> Postgres cap)", () => {
  it("allows up to the cap, then RATE_LIMITED with no Stripe call and no row; old rows fall out of the window", async () => {
    const stripe = useFakeStripe();
    const { user, jar } = await memberInRenewalWindow("nour");

    await withRedisDown(async () => {
      await attemptsUpToLimit(jar); // not failed closed
      expect(await freshAttempt(jar)).toEqual(RATE_LIMITED);
      expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT);
      expect(await rowCount()).toBe(CHECKOUT_RATE_LIMIT);

      // Rows from before the window no longer count.
      await db
        .update(payments)
        .set({ createdAt: sql`now() - interval '11 minutes'` })
        .where(eq(payments.userId, user.id));
      expect((await freshAttempt(jar)).ok).toBe(true);
      expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT + 1);
    });
  });

  it("Redis down: the cap is checked under the lock, so concurrent attempts at the cap add nothing", async () => {
    const stripe = useFakeStripe();
    const { jar } = await memberInRenewalWindow("nour");

    await withRedisDown(async () => {
      await attemptsUpToLimit(jar);
      await db.update(payments).set({ status: "expired" });
      const results = await Promise.all(
        Array.from({ length: 4 }, () => as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }))),
      );
      expect(results.every((r) => !r.ok && (r.error === "RATE_LIMITED" || r.error === "CONFLICT"))).toBe(true);
      expect(results.some((r) => !r.ok && r.error === "RATE_LIMITED")).toBe(true); // the lock holder hit the cap
      expect(await rowCount()).toBe(CHECKOUT_RATE_LIMIT);
      expect(stripe.calls).toHaveLength(CHECKOUT_RATE_LIMIT);
    });
  });
});

describe("checkout concurrency: one pooled connection per member", () => {
  /** Sessions in THIS database waiting for an advisory lock (the queue the try lock prevents). */
  async function advisoryWaiters(): Promise<number> {
    const [row] = await pgClient<{ n: number }[]>`
      select count(*)::int as n from pg_locks l
      join pg_database d on d.oid = l.database
      where l.locktype = 'advisory' and not l.granted and d.datname = current_database()`;
    return row.n;
  }

  it.each(["up", "down"] as const)(
    "Redis %s: a burst while one checkout waits on Stripe -> nobody queues on the lock; one Stripe call, one row",
    async (redis) => {
      const stripe = fakeStripe({ delayMs: 400 });
      setStripeForTests(stripe.gateway);
      const { jar } = await memberInRenewalWindow("nour");

      const run = async () => {
        const burst = Promise.all(
          Array.from({ length: 5 }, () => as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }))),
        );
        await new Promise((r) => setTimeout(r, 150)); // the winner is now inside the Stripe call
        const waiting = await advisoryWaiters();
        return { waiting, results: await burst };
      };
      const { waiting, results } = redis === "down" ? await withRedisDown(run) : await run();

      expect(waiting).toBe(0);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok && r.error === "CONFLICT")).toHaveLength(4);
      expect(stripe.calls).toHaveLength(1);
      expect(await rowCount()).toBe(1);
    },
  );
});

import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberships, payments, ROLE } from "@/db/schema";
import { AuthError, hasRole, type SessionUser } from "@/lib/auth";
import { DomainError } from "@/lib/data/errors";
import { env } from "@/lib/env";
import { RENEWAL_PERIOD_DAYS, type StartRenewalCheckoutInput } from "./config";
import { renewalWindow } from "./renewal-window";
import { getStripe } from "./stripe";

/** Statuses a member can pay to extend. Frozen must be unfrozen by staff; cancelled is final. */
const RENEWABLE_STATUSES = new Set(["active", "expired"]);

/**
 * Starts (or replays) a Stripe Checkout for renewing the viewer's own membership.
 *
 * Trust: the membership comes from the session user, the price from STRIPE_PRICE_ID and the
 * period from RENEWAL_PERIOD_DAYS. The input carries only the client's idempotency key.
 *
 * Rules, all checked before any Stripe call:
 * - The plan must be active or expired (INVALID_STATE otherwise).
 * - The renewal window must be open: last RENEWAL_WINDOW_DAYS days, or expired (RENEWAL_NOT_OPEN).
 * - At most one open checkout per membership: while one is pending and not yet expired at Stripe,
 *   any new attempt (any key) gets that checkout's URL back.
 *
 * Duplicate prevention:
 * 1. A transaction-scoped advisory lock per user. Concurrent attempts (same or different keys)
 *    run one after another, so the second sees the first's committed row. The partial unique index
 *    payments_one_pending_per_membership and UNIQUE (user_id, idempotency_key) are the backstops.
 * 2. Stripe's own idempotency key, derived from (user, key). If our transaction rolls back after
 *    Stripe created the session, a retry gets the same session back instead of a second one. The
 *    request parameters are deterministic for that reason (no random ids or timestamps in them).
 *
 * The transaction holds a pooled connection while Stripe answers (bounded by the 10s client timeout).
 */
export async function startRenewalCheckout(
  viewer: SessionUser,
  input: StartRenewalCheckoutInput,
  origin: string,
): Promise<{ url: string }> {
  if (!hasRole(viewer, ROLE.MEMBER)) throw new AuthError("FORBIDDEN");
  const scopedKey = `renewal:${viewer.id}:${input.idempotencyKey}`;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`renewal:${viewer.id}`}, 0))`);

    // Same attempt retried (double-click, network retry): same Checkout page, no Stripe call.
    const [existing] = await tx
      .select({ checkoutUrl: payments.checkoutUrl })
      .from(payments)
      .where(and(eq(payments.userId, viewer.id), eq(payments.idempotencyKey, input.idempotencyKey)))
      .limit(1);
    if (existing) return { url: existing.checkoutUrl };

    // The viewer's latest membership; ownership is in the WHERE clause.
    const [membership] = await tx
      .select({ id: memberships.id, status: memberships.status, endsAt: memberships.endsAt })
      .from(memberships)
      .where(eq(memberships.userId, viewer.id))
      .orderBy(desc(memberships.endsAt))
      .limit(1);
    if (!membership || !RENEWABLE_STATUSES.has(membership.status)) throw new DomainError("INVALID_STATE");
    if (!renewalWindow(membership, new Date()).open) throw new DomainError("RENEWAL_NOT_OPEN");

    // One open checkout per membership: reuse it while Stripe still accepts payment on it.
    const [pending] = await tx
      .select({
        id: payments.id,
        checkoutUrl: payments.checkoutUrl,
        live: sql<boolean>`${payments.expiresAt} > now()`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.membershipId, membership.id),
          eq(payments.userId, viewer.id),
          eq(payments.status, "pending"),
        ),
      )
      .limit(1);
    if (pending?.live) return { url: pending.checkoutUrl };
    if (pending) {
      // Past Stripe's expiry but the expired webhook never arrived: close it locally. A payment that
      // still lands on it is recorded by the webhook (expired -> paid) and re-checked there.
      await tx.update(payments).set({ status: "expired" }).where(eq(payments.id, pending.id));
    }

    const session = await getStripe().createCheckoutSession(
      {
        mode: "payment",
        line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
        client_reference_id: viewer.id,
        metadata: { app: "gym", purpose: "membership_renewal", membership_id: membership.id },
        success_url: `${origin}/membership?checkout=success`,
        cancel_url: `${origin}/membership?checkout=cancelled`,
      },
      { idempotencyKey: scopedKey },
    );
    if (!session.url || session.amount_total === null || !session.currency || !session.expires_at) {
      throw new Error("Stripe returned an incomplete checkout session");
    }

    // Whitelisted fields only; nothing here comes from client input except the validated key.
    await tx.insert(payments).values({
      userId: viewer.id,
      membershipId: membership.id,
      idempotencyKey: input.idempotencyKey,
      stripeCheckoutSessionId: session.id,
      amount: session.amount_total,
      currency: session.currency.toLowerCase(),
      periodDays: RENEWAL_PERIOD_DAYS,
      checkoutUrl: session.url,
      expiresAt: new Date(session.expires_at * 1000),
    });
    return { url: session.url };
  });
}

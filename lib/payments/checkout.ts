import "server-only";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { memberships, payments, ROLE } from "@/db/schema";
import { AuthError, hasRole, type SessionUser } from "@/lib/auth";
import { DomainError } from "@/lib/data/errors";
import { env } from "@/lib/env";
import { RENEWAL_PERIOD_DAYS, type StartRenewalCheckoutInput } from "./config";
import { canStartPurchase } from "./purchase-rule";
import { renewalWindow } from "./renewal-window";
import { getStripe } from "./stripe";

/** Statuses a member can pay to extend. Frozen must be unfrozen by staff; cancelled is final. */
const RENEWABLE_STATUSES = new Set(["active", "expired"]);

type CheckoutKind = (typeof payments.kind.enumValues)[number];

/**
 * One advisory lock per user for BOTH renewal and purchase checkouts, so concurrent attempts of
 * either kind run one after another and each sees the previous one's committed row.
 * (The key keeps its original "renewal:" name; changing it would buy nothing.)
 */
async function lockCheckoutsOf(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`renewal:${userId}`}, 0))`);
}

/** Same attempt retried (double-click, network retry): same Checkout page, no Stripe call. */
async function replayedUrl(tx: Tx, viewer: SessionUser, idempotencyKey: string): Promise<string | null> {
  const [existing] = await tx
    .select({ checkoutUrl: payments.checkoutUrl })
    .from(payments)
    .where(and(eq(payments.userId, viewer.id), eq(payments.idempotencyKey, idempotencyKey)))
    .limit(1);
  return existing?.checkoutUrl ?? null;
}

/**
 * The shared tail of both checkouts, run under lockCheckoutsOf after the caller's state checks:
 * reuse the one open checkout (`pendingFilter`) while Stripe still accepts payment on it, otherwise
 * close it if stale, create a Stripe session and record it. Whitelisted fields only: nothing here
 * comes from client input except the validated idempotency key.
 */
async function openCheckout(
  tx: Tx,
  viewer: SessionUser,
  opts: {
    kind: CheckoutKind;
    membershipId: string | null;
    idempotencyKey: string;
    origin: string;
    pendingFilter: SQL;
    metadata: Record<string, string>;
  },
): Promise<{ url: string }> {
  const [pending] = await tx
    .select({
      id: payments.id,
      checkoutUrl: payments.checkoutUrl,
      live: sql<boolean>`${payments.expiresAt} > now()`,
    })
    .from(payments)
    .where(and(opts.pendingFilter, eq(payments.userId, viewer.id), eq(payments.status, "pending")))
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
      metadata: { app: "gym", ...opts.metadata },
      success_url: `${opts.origin}/membership?checkout=success`,
      cancel_url: `${opts.origin}/membership?checkout=cancelled`,
    },
    // Scoped per kind and user, deterministic per attempt: a retry after our rollback gets the
    // same Stripe session back instead of a second one.
    { idempotencyKey: `${opts.kind}:${viewer.id}:${opts.idempotencyKey}` },
  );
  if (!session.url || session.amount_total === null || !session.currency || !session.expires_at) {
    throw new Error("Stripe returned an incomplete checkout session");
  }

  await tx.insert(payments).values({
    userId: viewer.id,
    kind: opts.kind,
    membershipId: opts.membershipId,
    idempotencyKey: opts.idempotencyKey,
    stripeCheckoutSessionId: session.id,
    amount: session.amount_total,
    currency: session.currency.toLowerCase(),
    periodDays: RENEWAL_PERIOD_DAYS,
    checkoutUrl: session.url,
    expiresAt: new Date(session.expires_at * 1000),
  });
  return { url: session.url };
}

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
 * 2. Stripe's own idempotency key, derived from (kind, user, key). If our transaction rolls back
 *    after Stripe created the session, a retry gets the same session back instead of a second one.
 *    The request parameters are deterministic for that reason (no random ids or timestamps in them).
 *
 * The transaction holds a pooled connection while Stripe answers (bounded by the 10s client timeout).
 */
export async function startRenewalCheckout(
  viewer: SessionUser,
  input: StartRenewalCheckoutInput,
  origin: string,
): Promise<{ url: string }> {
  if (!hasRole(viewer, ROLE.MEMBER)) throw new AuthError("FORBIDDEN");

  return db.transaction(async (tx) => {
    await lockCheckoutsOf(tx, viewer.id);
    const replay = await replayedUrl(tx, viewer, input.idempotencyKey);
    if (replay) return { url: replay };

    // The viewer's latest membership; ownership is in the WHERE clause.
    const [membership] = await tx
      .select({ id: memberships.id, status: memberships.status, endsAt: memberships.endsAt })
      .from(memberships)
      .where(eq(memberships.userId, viewer.id))
      .orderBy(desc(memberships.endsAt))
      .limit(1);
    if (!membership || !RENEWABLE_STATUSES.has(membership.status)) throw new DomainError("INVALID_STATE");
    if (!renewalWindow(membership, new Date()).open) throw new DomainError("RENEWAL_NOT_OPEN");

    return openCheckout(tx, viewer, {
      kind: "renewal",
      membershipId: membership.id,
      idempotencyKey: input.idempotencyKey,
      origin,
      pendingFilter: eq(payments.membershipId, membership.id),
      metadata: { purpose: "membership_renewal", membership_id: membership.id },
    });
  });
}

/**
 * Starts (or replays) a Stripe Checkout for buying a NEW plan (no plan yet, or the last one was
 * cancelled). Same trust model, lock, idempotency and Stripe key scheme as renewal (prefix
 * "purchase:"). One open purchase checkout per user (payments_one_pending_purchase_per_user).
 * The plan itself is created by the webhook once Stripe confirms payment, never here.
 */
export async function startPurchaseCheckout(
  viewer: SessionUser,
  input: StartRenewalCheckoutInput,
  origin: string,
): Promise<{ url: string }> {
  if (!hasRole(viewer, ROLE.MEMBER)) throw new AuthError("FORBIDDEN");

  return db.transaction(async (tx) => {
    await lockCheckoutsOf(tx, viewer.id);
    const replay = await replayedUrl(tx, viewer, input.idempotencyKey);
    if (replay) return { url: replay };

    const plans = await tx
      .select({ status: memberships.status, endsAt: memberships.endsAt })
      .from(memberships)
      .where(eq(memberships.userId, viewer.id));
    if (!canStartPurchase(plans, new Date())) throw new DomainError("INVALID_STATE");

    return openCheckout(tx, viewer, {
      kind: "purchase",
      membershipId: null,
      idempotencyKey: input.idempotencyKey,
      origin,
      pendingFilter: eq(payments.kind, "purchase"),
      metadata: { purpose: "membership_purchase" },
    });
  });
}

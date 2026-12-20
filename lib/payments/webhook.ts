import "server-only";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/db";
import { memberships, payments, stripeEvents, type PaymentReviewReason } from "@/db/schema";
import { lockMembershipsOf, startMembershipInTx } from "@/lib/data/memberships";
import { invalidateMembershipCache } from "@/lib/redis/membership-cache";
import { renewalWindow } from "./renewal-window";

export type WebhookOutcome =
  /** Not an event type this app acts on. Nothing written. */
  | "ignored"
  /** A checkout session that is not in our payments table (the sandbox is shared). Nothing written. */
  | "unknown_session"
  /** Event id already processed, or the payment already settled. No change. */
  | "duplicate"
  /** Event recorded; no payment change needed (e.g. completed but still unpaid). */
  | "recorded"
  /** Membership extended (renewal) or created (purchase), and the payment marked paid. */
  | "applied"
  /** Payment marked paid but NOT applied: needs an admin (review_reason says why). */
  | "flagged"
  /** Payment marked failed or expired. */
  | "closed";

type CheckoutEvent = Extract<
  Stripe.Event,
  {
    type:
      | "checkout.session.completed"
      | "checkout.session.async_payment_succeeded"
      | "checkout.session.async_payment_failed"
      | "checkout.session.expired";
  }
>;

function isCheckoutEvent(event: Stripe.Event): event is CheckoutEvent {
  return (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded" ||
    event.type === "checkout.session.async_payment_failed" ||
    event.type === "checkout.session.expired"
  );
}

function paymentIntentId(session: Stripe.Checkout.Session): string | null {
  const pi = session.payment_intent;
  if (!pi) return null;
  return typeof pi === "string" ? pi : pi.id;
}

/** What the event asks for: settle as paid, close as failed/expired, or nothing yet. */
function intentOf(event: CheckoutEvent): "paid" | "failed" | "expired" | "none" {
  switch (event.type) {
    case "checkout.session.completed":
      // Delayed payment methods complete with payment_status "unpaid"; async_payment_succeeded follows.
      return event.data.object.payment_status === "paid" ? "paid" : "none";
    case "checkout.session.async_payment_succeeded":
      return "paid";
    case "checkout.session.async_payment_failed":
      return "failed";
    case "checkout.session.expired":
      return "expired";
  }
}

/**
 * Applies one verified Stripe event. Caller must have verified the signature.
 *
 * Exactly-once extension:
 * - stripe_events (PK event_id) is inserted in the SAME transaction as the effect, so a redelivered
 *   event is a no-op, and a failed attempt rolls the event row back so Stripe's retry reprocesses.
 *   A concurrent duplicate blocks on the uncommitted PK insert, then conflicts.
 * - The payment row is locked FOR UPDATE; once it is paid (applied or flagged) no other event for
 *   the same session changes it again.
 * Lock order: payment row -> per-user membership advisory lock -> membership row. Admin plan
 * starts take only the advisory lock and nothing else locks payments, so there is no cycle.
 * - renewal: applied only if the renewal window is still open (see renewal-window.ts) and the
 *   member has no OTHER current plan.
 * - purchase: creates the plan via startMembershipInTx, which re-checks "no current plan" under
 *   the lock; if one exists (e.g. an admin assigned a plan meanwhile) the payment is flagged.
 */
export async function applyStripeEvent(event: Stripe.Event): Promise<WebhookOutcome> {
  if (!isCheckoutEvent(event)) return "ignored";
  const session = event.data.object;

  // Shared sandbox: sessions created by another project are none of our business. Write nothing.
  const [known] = await db
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.stripeCheckoutSessionId, session.id))
    .limit(1);
  if (!known) return "unknown_session";

  const result = await db.transaction(async (tx): Promise<{ outcome: WebhookOutcome; userId?: string }> => {
    const [fresh] = await tx
      .insert(stripeEvents)
      .values({ eventId: event.id, type: event.type })
      .onConflictDoNothing({ target: stripeEvents.eventId })
      .returning({ eventId: stripeEvents.eventId });
    if (!fresh) return { outcome: "duplicate" };

    const [payment] = await tx.select().from(payments).where(eq(payments.id, known.id)).for("update");
    if (!payment || payment.status === "paid" || payment.appliedAt) return { outcome: "duplicate" };

    const intent = intentOf(event);
    if (intent === "none") return { outcome: "recorded" };

    if (intent === "failed" || intent === "expired") {
      // Only an open checkout can close; a late "expired" never overrides a settled payment.
      if (payment.status !== "pending") return { outcome: "duplicate" };
      await tx.update(payments).set({ status: intent }).where(eq(payments.id, payment.id));
      return { outcome: "closed" };
    }

    const settled = { status: "paid" as const, stripePaymentIntentId: paymentIntentId(session) };
    const flag = async (reason: PaymentReviewReason) => {
      await tx.update(payments).set({ ...settled, reviewReason: reason }).where(eq(payments.id, payment.id));
      return { outcome: "flagged" as const };
    };

    // Defence in depth: the charged amount must be what we recorded when the session was created.
    if (session.amount_total !== payment.amount || session.currency?.toLowerCase() !== payment.currency) {
      return flag("amount_mismatch");
    }

    if (payment.kind === "purchase") {
      const startsAt = new Date();
      const created = await startMembershipInTx(tx, payment.userId, {
        plan: "monthly",
        startsAt,
        endsAt: new Date(startsAt.getTime() + payment.periodDays * 86_400_000),
      });
      if (!created) return flag("already_has_membership");
      await tx
        .update(payments)
        .set({ ...settled, membershipId: created.id, appliedAt: sql`now()` })
        .where(eq(payments.id, payment.id));
      return { outcome: "applied", userId: created.userId };
    }

    const membershipId = payment.membershipId;
    if (!membershipId) return flag("membership_missing"); // excluded by a CHECK; fail safe

    // Same per-user lock as plan starts: no admin "Add plan" can slip in between this check and the
    // UPDATE below. Reactivating an old plan while another one is current is not allowed.
    await lockMembershipsOf(tx, payment.userId);
    const [otherCurrent] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, payment.userId),
          ne(memberships.id, membershipId),
          inArray(memberships.status, ["active", "frozen"]),
        ),
      )
      .limit(1);
    if (otherCurrent) return flag("already_has_membership");

    // Lock the membership, then re-check state and the renewal window at apply time. Two checkouts
    // opened before either was paid: the first payment moves ends_at out of the window, so the
    // second is recorded as paid but not applied (already_renewed) instead of extending again.
    const [current] = await tx
      .select({ status: memberships.status, endsAt: memberships.endsAt })
      .from(memberships)
      .where(and(eq(memberships.id, membershipId), eq(memberships.userId, payment.userId)))
      .for("update");
    if (!current) return flag("membership_missing");
    if (current.status === "frozen") return flag("membership_frozen");
    if (current.status === "cancelled") return flag("membership_cancelled");
    if (!renewalWindow(current, new Date()).open) return flag("already_renewed");

    // Extend from max(now, ends_at): an expired plan restarts today, an active one stacks on its end.
    const [extended] = await tx
      .update(memberships)
      .set({
        status: "active",
        endsAt: sql`greatest(now(), ${memberships.endsAt}) + make_interval(days => ${payment.periodDays})`,
      })
      .where(
        and(
          eq(memberships.id, membershipId),
          eq(memberships.userId, payment.userId),
          inArray(memberships.status, ["active", "expired"]),
        ),
      )
      .returning({ userId: memberships.userId });
    if (!extended) return flag("membership_missing"); // unreachable under the row lock; fail safe

    await tx
      .update(payments)
      .set({ ...settled, appliedAt: sql`now()` })
      .where(eq(payments.id, payment.id));
    return { outcome: "applied", userId: extended.userId };
  });

  // After commit, so the gate never re-caches the pre-renewal state.
  if (result.userId) await invalidateMembershipCache(result.userId);
  return result.outcome;
}

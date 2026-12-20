import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/db";
import { memberships, payments, stripeEvents, type PaymentReviewReason } from "@/db/schema";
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
  /** Membership extended and the payment marked paid. */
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
 * Lock order: payment row -> membership row. Nothing else locks payments, so there is no cycle.
 * A paid payment is applied only if the renewal window is still open (see renewal-window.ts).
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

    // Lock the membership, then re-check state and the renewal window at apply time. Two checkouts
    // opened before either was paid: the first payment moves ends_at out of the window, so the
    // second is recorded as paid but not applied (already_renewed) instead of extending again.
    const [current] = await tx
      .select({ status: memberships.status, endsAt: memberships.endsAt })
      .from(memberships)
      .where(and(eq(memberships.id, payment.membershipId), eq(memberships.userId, payment.userId)))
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
          eq(memberships.id, payment.membershipId),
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

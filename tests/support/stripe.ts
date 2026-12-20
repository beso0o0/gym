import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { env } from "@/lib/env";
import type { CreatedCheckoutSession, StripeGateway } from "@/lib/payments/stripe";
import { POST as stripeWebhookPOST } from "@/app/api/stripe/webhook/route";

export const FAKE_AMOUNT = 25_000;
export const FAKE_CURRENCY = "egp";

type CreateCall = Parameters<StripeGateway["createCheckoutSession"]>;

/**
 * A fake Stripe gateway: records every create call and returns a new session each time.
 * delayMs widens the race window in concurrency tests. failTimes makes the first N calls throw.
 */
export function fakeStripe(opts: { delayMs?: number; failTimes?: number } = {}) {
  const calls: CreateCall[] = [];
  let failuresLeft = opts.failTimes ?? 0;
  const gateway: StripeGateway = {
    async createCheckoutSession(params, options): Promise<CreatedCheckoutSession> {
      calls.push([params, options]);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (failuresLeft > 0) {
        failuresLeft--;
        throw new Error("fake Stripe outage");
      }
      const id = `cs_test_${randomUUID().replace(/-/g, "")}`;
      return {
        id,
        url: `https://checkout.stripe.test/pay/${id}`,
        amount_total: FAKE_AMOUNT,
        currency: FAKE_CURRENCY,
        expires_at: Math.floor(Date.now() / 1000) + 24 * 3600, // Stripe's default lifetime
      };
    },
  };
  return { gateway, calls };
}

type SessionOverrides = {
  id: string;
  amount_total?: number | null;
  currency?: string | null;
  payment_status?: "paid" | "unpaid" | "no_payment_required";
  payment_intent?: string | null;
};

export type CheckoutEventType =
  | "checkout.session.completed"
  | "checkout.session.async_payment_succeeded"
  | "checkout.session.async_payment_failed"
  | "checkout.session.expired";

/** A minimal Stripe event payload for a checkout session, as Stripe would POST it. */
export function checkoutEvent(type: CheckoutEventType, session: SessionOverrides, eventId = `evt_${randomUUID().replace(/-/g, "")}`) {
  return {
    id: eventId,
    object: "event",
    api_version: "2025-01-01",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: {
      object: {
        object: "checkout.session",
        amount_total: FAKE_AMOUNT,
        currency: FAKE_CURRENCY,
        payment_status: "paid",
        payment_intent: `pi_${randomUUID().replace(/-/g, "")}`,
        ...session,
      },
    },
  };
}

/** POST /api/stripe/webhook with a body signed by the (test) webhook secret, unless overridden. */
export async function postWebhook(
  payload: unknown,
  opts: { signature?: string | null; secret?: string } = {},
): Promise<{ status: number; body: unknown }> {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const signature =
    opts.signature === undefined
      ? Stripe.webhooks.generateTestHeaderString({ payload: body, secret: opts.secret ?? env.STRIPE_WEBHOOK_SECRET })
      : opts.signature;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== null) headers["stripe-signature"] = signature;
  const res = await stripeWebhookPOST(new Request("http://localhost/api/stripe/webhook", { method: "POST", headers, body }));
  return { status: res.status, body: await res.json() };
}

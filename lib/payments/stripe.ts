import "server-only";
import Stripe from "stripe";
import { env } from "@/lib/env";

/** The fields of a created Checkout Session the app stores. */
export type CreatedCheckoutSession = Pick<
  Stripe.Checkout.Session,
  "id" | "url" | "amount_total" | "currency" | "expires_at"
>;

/**
 * The only Stripe API calls the app makes. A narrow seam so tests can swap in a fake: no network
 * in tests, and the number of calls can be asserted.
 */
export type StripeGateway = {
  createCheckoutSession(
    params: Stripe.Checkout.SessionCreateParams,
    options: { idempotencyKey: string },
  ): Promise<CreatedCheckoutSession>;
};

function createStripeGateway(secretKey: string): StripeGateway {
  // 10s timeout bounds how long a checkout request (and its DB transaction) can wait on Stripe.
  // One network retry is safe: every create carries an idempotency key, so Stripe dedupes it.
  const stripe = new Stripe(secretKey, { timeout: 10_000, maxNetworkRetries: 1 });
  return {
    async createCheckoutSession(params, options) {
      const session = await stripe.checkout.sessions.create(params, { idempotencyKey: options.idempotencyKey });
      return {
        id: session.id,
        url: session.url,
        amount_total: session.amount_total,
        currency: session.currency,
        expires_at: session.expires_at,
      };
    },
  };
}

let gateway: StripeGateway | undefined;

export function getStripe(): StripeGateway {
  gateway ??= createStripeGateway(env.STRIPE_SECRET_KEY);
  return gateway;
}

/** Tests only: swap the gateway for a fake. Returns the previous one. */
export function setStripeForTests(next: StripeGateway | undefined): StripeGateway | undefined {
  if (env.NODE_ENV === "production") throw new Error("setStripeForTests is for tests only");
  const previous = gateway;
  gateway = next;
  return previous;
}

/**
 * Verifies the Stripe-Signature header over the exact raw body and returns the event.
 * Throws on a bad or stale signature. Local HMAC check: no network call.
 */
export function constructStripeEvent(rawBody: string, signature: string): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
}

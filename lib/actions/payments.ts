"use server";

import { headers } from "next/headers";
import { ROLE } from "@/db/schema";
import { fail, ok, parseInput, runAction, type ActionResult } from "@/lib/action-result";
import { requireRole } from "@/lib/auth";
import * as checkout from "@/lib/payments/checkout";
import { checkoutOriginSchema, startRenewalCheckoutSchema } from "@/lib/payments/config";

/**
 * MEMBER only. Input: { idempotencyKey } and nothing else: the membership comes from the session,
 * the price from the server. Retrying with the same key returns the same Checkout URL.
 * The membership is extended later by the Stripe webhook, never by this action or the redirect.
 */
export async function startRenewalCheckout(input: unknown): Promise<ActionResult<{ url: string }>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.MEMBER);
    const parsed = parseInput(startRenewalCheckoutSchema, input);
    if (!parsed.ok) return parsed.result;

    // Next has already checked that Origin matches Host for this Server Action (its CSRF check).
    const origin = checkoutOriginSchema.safeParse((await headers()).get("origin"));
    if (!origin.success) return fail("INVALID_INPUT", ["origin: missing or invalid"]);

    return ok(await checkout.startRenewalCheckout(viewer, parsed.data, origin.data));
  });
}

/**
 * MEMBER only. Buy a NEW plan (no plan yet, or the last one was cancelled). Same input and checks
 * as renewal: { idempotencyKey } only; user from the session, price and period from the server.
 * The plan is created later by the Stripe webhook, never by this action or the redirect.
 */
export async function startPurchaseCheckout(input: unknown): Promise<ActionResult<{ url: string }>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.MEMBER);
    const parsed = parseInput(startRenewalCheckoutSchema, input);
    if (!parsed.ok) return parsed.result;

    const origin = checkoutOriginSchema.safeParse((await headers()).get("origin"));
    if (!origin.success) return fail("INVALID_INPUT", ["origin: missing or invalid"]);

    return ok(await checkout.startPurchaseCheckout(viewer, parsed.data, origin.data));
  });
}

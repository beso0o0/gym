import { z } from "zod";

/** Days one paid renewal adds to a membership. Server-side only; stored per payment as period_days. */
export const RENEWAL_PERIOD_DAYS = 30;

/** Input of startRenewalCheckout. strictObject: price, amount or membershipId keys are rejected. */
export const startRenewalCheckoutSchema = z.strictObject({ idempotencyKey: z.uuid() });
export type StartRenewalCheckoutInput = z.infer<typeof startRenewalCheckoutSchema>;

/** The page origin, used to build Checkout's return URLs. Only http(s) origins. */
export const checkoutOriginSchema = z
  .url()
  .refine((u) => u.startsWith("http://") || u.startsWith("https://"), "must be an http(s) origin")
  .transform((u) => new URL(u).origin);

/** ?checkout= on /membership after returning from Stripe. Display only: never changes data. */
export const checkoutReturnSchema = z.enum(["success", "cancelled"]).optional().catch(undefined);

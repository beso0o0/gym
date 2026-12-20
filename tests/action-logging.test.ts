import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeUnexpectedError, runAction } from "@/lib/action-result";
import { startRenewalCheckout } from "@/lib/actions/payments";
import { setStripeForTests } from "@/lib/payments/stripe";
import { as, memberInRenewalWindow } from "./helpers";

// Anything that looks like a Stripe key or webhook secret must never reach the log.
const KEY_LIKE = /(?:sk|rk|pk)_(?:test|live)_|whsec_/i;
// Fakes are built at runtime so no key-shaped literal sits in source (secret scanners block those).
const SECRET_KEY = "sk_" + "test_" + "x".repeat(24);
const LIVE_KEY = "sk_" + "live_" + "y".repeat(24);
const RESTRICTED_KEY = "rk_" + "test_" + "z".repeat(24);
const WEBHOOK_SECRET = "wh" + "sec_" + "w".repeat(24);
const SECRETS = `${SECRET_KEY} ${LIVE_KEY} ${RESTRICTED_KEY} ${WEBHOOK_SECRET}`;

function captureConsoleError() {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  return {
    text: () => spy.mock.calls.map((args) => args.map(String).join(" ")).join("\n"),
  };
}

function stripeError(raw: Record<string, unknown>) {
  return new Stripe.errors.StripeInvalidRequestError({
    message: `Invalid API key provided: ${SECRETS}`,
    requestId: "req_test",
    statusCode: 400,
    headers: { authorization: `Bearer ${SECRET_KEY}` },
    ...raw,
  } as ConstructorParameters<typeof Stripe.errors.StripeInvalidRequestError>[0]);
}

afterEach(() => {
  vi.restoreAllMocks();
  setStripeForTests(undefined);
});

describe("unexpected-error logging never leaks key-like strings", () => {
  it("Stripe error through the real renewal action: logs class, Stripe type and code; no message, no keys", async () => {
    const log = captureConsoleError();
    setStripeForTests({
      createCheckoutSession: async () => {
        throw stripeError({ code: "resource_missing", param: `line_items[0] ${SECRET_KEY}` });
      },
    });
    const { jar } = await memberInRenewalWindow("nour");

    const res = await as(jar, () => startRenewalCheckout({ idempotencyKey: randomUUID() }));

    expect(res).toEqual({ ok: false, error: "INTERNAL" });
    const text = log.text();
    expect(text).toContain("class=StripeInvalidRequestError");
    expect(text).toContain("stripe_type=StripeInvalidRequestError");
    expect(text).toContain("stripe_code=resource_missing");
    expect(text).not.toMatch(KEY_LIKE);
    expect(text).not.toContain("Invalid API key");
    expect(text).not.toContain("req_test");
  });

  it("generic and wrapped errors: class only; message and cause are dropped", async () => {
    const log = captureConsoleError();
    class DrizzleQueryError extends Error {}
    const cases: unknown[] = [
      new Error(`connect failed ${SECRETS}`),
      new DrizzleQueryError(`Failed query: select ... params: ${SECRET_KEY}`, { cause: new Error(WEBHOOK_SECRET) }),
      new TypeError(`bad ${LIVE_KEY}`),
    ];
    for (const error of cases) {
      await runAction(async () => {
        throw error;
      });
    }
    const text = log.text();
    expect(text).toContain("class=Error");
    expect(text).toContain("class=DrizzleQueryError");
    expect(text).toContain("class=TypeError");
    expect(text).not.toMatch(KEY_LIKE);
    expect(text).not.toContain("connect failed");
    expect(text).not.toContain("Failed query");
  });

  it("hostile values: a key-like class name, Stripe code or type, and thrown non-errors are not logged", async () => {
    const log = captureConsoleError();
    class Hostile extends Error {}
    Object.defineProperty(Hostile, "name", { value: SECRET_KEY });
    const keyedStripe = stripeError({ code: WEBHOOK_SECRET });
    Object.defineProperty(keyedStripe, "type", { value: RESTRICTED_KEY });

    const cases: unknown[] = [new Hostile("x"), keyedStripe, SECRETS, { apiKey: SECRET_KEY }, null];
    for (const error of cases) {
      await runAction(async () => {
        throw error;
      });
    }
    const text = log.text();
    expect(text).toContain("class=[unnamed]");
    expect(text).toContain("stripe_type=- stripe_code=-");
    expect(text).toContain("non-error (string)");
    expect(text).toContain("non-error (object)");
    expect(text).not.toMatch(KEY_LIKE);
  });

  it("free-form values are not logged even when they contain no key", () => {
    const spaced = stripeError({ code: "contains spaces and words" });
    expect(describeUnexpectedError(spaced)).toBe(
      "class=StripeInvalidRequestError stripe_type=StripeInvalidRequestError stripe_code=-",
    );
  });
});

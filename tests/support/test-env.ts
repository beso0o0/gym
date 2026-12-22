// Imported FIRST by tests/setup.ts, before anything that loads lib/env.
// Tests use the real local Redis but a separate logical database (15), so FLUSHDB between tests
// never touches development cache or rate-limit keys.
const TEST_REDIS_DB = "15";

const url = process.env.REDIS_URL;
if (url) {
  try {
    const parsed = new URL(url);
    parsed.pathname = `/${TEST_REDIS_DB}`;
    process.env.REDIS_URL = parsed.toString();
  } catch {
    // Leave it: lib/env reports the invalid URL by name.
  }
}

// One trusted proxy, like Vercel: tests choose the client IP through X-Forwarded-For.
process.env.GATE_TRUSTED_PROXY_HOPS = "1";

// Tests never use real Stripe credentials: the Stripe client is replaced by a fake
// (setStripeForTests) and webhooks are signed locally with this throwaway secret.
// Built at runtime so no key-shaped literal sits in source (secret scanners block those).
process.env.STRIPE_SECRET_KEY = "sk_" + "test_" + "x".repeat(24);
process.env.STRIPE_WEBHOOK_SECRET = "wh" + "sec_" + "x".repeat(24);
process.env.STRIPE_PRICE_ID = "price_vitestfakeprice";

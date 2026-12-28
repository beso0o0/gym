import { z } from "zod";

// Single place that reads process.env. Parsed at import so a bad config fails fast.
// Not marked "server-only" because tooling (drizzle-kit, vitest config) imports it;
// the window guard keeps it out of client bundles at runtime.
if (typeof window !== "undefined") {
  throw new Error("lib/env must not be imported in client code");
}

const postgresUrl = z
  .url()
  .refine((u) => u.startsWith("postgres://") || u.startsWith("postgresql://"), "must be a postgres URL");

const redisUrl = z
  .url()
  .refine((u) => u.startsWith("redis://") || u.startsWith("rediss://"), "must be a redis URL");

/** Empty strings in .env mean "unset" for optional variables. */
const optional = <S extends z.ZodType>(schema: S) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const gateSecret = z.string().min(32, "must be at least 32 characters");

/** Hosts that only make sense on a developer machine (Docker Compose). */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const isLocalUrl = (url: string) => LOCAL_HOSTS.has(new URL(url).hostname);

const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    /** Set by Vercel itself on every build and function. Turns on the hosted-deploy checks below. */
    VERCEL_ENV: optional(z.enum(["production", "preview", "development"])),
    DATABASE_URL: postgresUrl,
    REDIS_URL: redisUrl,
    /** HMAC key for member check-in QR tokens. */
    GATE_TOKEN_SECRET: gateSecret,
    /** During a key rotation: the old key, still accepted until GATE_TOKEN_SECRET_PREVIOUS_UNTIL. */
    GATE_TOKEN_SECRET_PREVIOUS: optional(gateSecret),
    GATE_TOKEN_SECRET_PREVIOUS_UNTIL: optional(z.iso.datetime({ offset: true }).pipe(z.coerce.date())),
    /** Minimum time between two check-ins of the same member. */
    GATE_COOLDOWN_SECONDS: optional(z.coerce.number().int().min(0).max(86_400)).transform((v) => v ?? 300),
    /** Reverse proxies in front of the app; 0 = X-Forwarded-For is ignored entirely. */
    GATE_TRUSTED_PROXY_HOPS: optional(z.coerce.number().int().min(0).max(5)).transform((v) => v ?? 0),
    /** Stripe API key. Test mode (sk_test_) only, in every environment (see the refine below). */
    STRIPE_SECRET_KEY: z.string().regex(/^sk_(test|live)_[A-Za-z0-9]+$/, "must be a Stripe secret key (sk_test_...)"),
    /** Signing secret of the webhook endpoint (or of `stripe listen`). */
    STRIPE_WEBHOOK_SECRET: z.string().regex(/^whsec_[A-Za-z0-9]+$/, "must be a Stripe webhook secret (whsec_...)"),
    /** The one-time Price charged for one membership renewal. A price ID, not a product ID. */
    STRIPE_PRICE_ID: z.string().regex(/^price_[A-Za-z0-9]+$/, "must be a Stripe price ID (price_...), not a product ID"),
    /** Public credentials shown on the sign-in page, independently by role. */
    DEMO_ADMIN_EMAIL: optional(z.email()),
    DEMO_ADMIN_PASSWORD: optional(z.string().max(256)),
    DEMO_LOGIN_EMAIL: optional(z.email()),
    DEMO_LOGIN_PASSWORD: optional(z.string().max(256)),
    /** Vercel Cron sends it as a Bearer token to /api/cron/refresh-demo. Unset = that route refuses to run. */
    CRON_SECRET: optional(z.string().min(32, "must be at least 32 characters")),
  })
  .refine((e) => (e.DEMO_ADMIN_EMAIL === undefined) === (e.DEMO_ADMIN_PASSWORD === undefined), {
    message: "set together with DEMO_ADMIN_EMAIL",
    path: ["DEMO_ADMIN_PASSWORD"],
  })
  .refine((e) => (e.DEMO_LOGIN_EMAIL === undefined) === (e.DEMO_LOGIN_PASSWORD === undefined), {
    message: "set together with DEMO_LOGIN_EMAIL",
    path: ["DEMO_LOGIN_PASSWORD"],
  })
  .refine(
    (e) => (e.GATE_TOKEN_SECRET_PREVIOUS === undefined) === (e.GATE_TOKEN_SECRET_PREVIOUS_UNTIL === undefined),
    { message: "set together with GATE_TOKEN_SECRET_PREVIOUS", path: ["GATE_TOKEN_SECRET_PREVIOUS_UNTIL"] },
  )
  // Owner decision: this deployment runs Stripe in test mode only, production included. The
  // webhook's livemode guard is off when NODE_ENV=production, so this is what keeps live mode out.
  // Going live is a deliberate change to this rule, never a config accident.
  .refine((e) => e.STRIPE_SECRET_KEY.startsWith("sk_test_"), {
    message: "must be a test-mode key (sk_test_); live mode is not enabled for this app",
    path: ["STRIPE_SECRET_KEY"],
  })
  // On Vercel (VERCEL_ENV set) the local Docker services do not exist: refuse them, and require
  // TLS to Redis. Not applied to local `next build`, which runs with NODE_ENV=production too.
  .refine((e) => e.VERCEL_ENV === undefined || !isLocalUrl(e.DATABASE_URL), {
    message: "must not point at a local host on Vercel",
    path: ["DATABASE_URL"],
  })
  .refine((e) => e.VERCEL_ENV === undefined || e.REDIS_URL.startsWith("rediss://"), {
    message: "must use TLS (rediss://) on Vercel",
    path: ["REDIS_URL"],
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

function formatIssues(error: z.ZodError): string {
  // Names and messages only. Never echo values.
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

/** Pure: validates an environment object. Throws with variable names and messages, never values. */
export function parseServerEnv(source: NodeJS.ProcessEnv | Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment: ${formatIssues(result.error)}`);
  }
  return result.data;
}

export const env: ServerEnv = parseServerEnv(process.env);

const testEnvSchema = z
  .object({ DATABASE_URL: postgresUrl, TEST_DATABASE_URL: postgresUrl })
  .refine((e) => e.DATABASE_URL !== e.TEST_DATABASE_URL, {
    message: "must differ from DATABASE_URL",
    path: ["TEST_DATABASE_URL"],
  });

/** Used by vitest.config.ts only. Refuses to run tests against the app database. */
export function parseTestEnv(source: NodeJS.ProcessEnv = process.env) {
  const result = testEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid test environment: ${formatIssues(result.error)}`);
  }
  return result.data;
}

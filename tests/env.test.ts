import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env";

// Key-shaped values are built at runtime so no such literal sits in source (secret scanners).
const TEST_KEY = "sk_" + "test_" + "a".repeat(24);
const LIVE_KEY = "sk_" + "live_" + "a".repeat(24);
const WEBHOOK_SECRET = "wh" + "sec_" + "b".repeat(24);
const SECRET_MARKER = "Zq9SecretMarkerNotToBeEchoed";

const LOCAL = {
  NODE_ENV: "development",
  DATABASE_URL: "postgresql://u:p@127.0.0.1:5433/gym",
  REDIS_URL: "redis://127.0.0.1:6381",
  GATE_TOKEN_SECRET: "g".repeat(40),
  STRIPE_SECRET_KEY: TEST_KEY,
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_ID: "price_envtestfake",
};

const HOSTED = {
  ...LOCAL,
  NODE_ENV: "production",
  VERCEL_ENV: "production",
  DATABASE_URL: `postgresql://u:${SECRET_MARKER}@db-pooler.example.invalid/neondb?sslmode=require`,
  REDIS_URL: `rediss://default:${SECRET_MARKER}@redis.example.invalid:6379`,
};

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a throw");
}

describe("server env validation", () => {
  it("takes the demo login as a pair: both set, or neither", () => {
    const admin = { DEMO_ADMIN_EMAIL: "admin@example.test", DEMO_ADMIN_PASSWORD: crypto.randomUUID() };
    expect(parseServerEnv({ ...LOCAL, ...admin }).DEMO_ADMIN_EMAIL).toBe(admin.DEMO_ADMIN_EMAIL);
    expect(() => parseServerEnv({ ...LOCAL, DEMO_ADMIN_EMAIL: admin.DEMO_ADMIN_EMAIL })).toThrow(/DEMO_ADMIN_PASSWORD/);
    expect(() => parseServerEnv({ ...LOCAL, DEMO_ADMIN_PASSWORD: admin.DEMO_ADMIN_PASSWORD })).toThrow(/DEMO_ADMIN_EMAIL/);
    const demo = { DEMO_LOGIN_EMAIL: "member@example.test", DEMO_LOGIN_PASSWORD: "public-demo-password" };
    expect(parseServerEnv({ ...LOCAL, ...demo }).DEMO_LOGIN_EMAIL).toBe(demo.DEMO_LOGIN_EMAIL);
    expect(parseServerEnv({ ...LOCAL, DEMO_LOGIN_EMAIL: "", DEMO_LOGIN_PASSWORD: "" }).DEMO_LOGIN_EMAIL).toBeUndefined();
    for (const half of [{ DEMO_LOGIN_EMAIL: demo.DEMO_LOGIN_EMAIL }, { DEMO_LOGIN_PASSWORD: demo.DEMO_LOGIN_PASSWORD }]) {
      expect(errorOf(() => parseServerEnv({ ...LOCAL, ...half }))).toMatch(/DEMO_LOGIN_PASSWORD/);
    }
  });

  it("accepts the local Docker setup and a correct hosted (Vercel) setup", () => {
    expect(parseServerEnv(LOCAL).NODE_ENV).toBe("development");
    const hosted = parseServerEnv(HOSTED);
    expect(hosted.VERCEL_ENV).toBe("production");
    expect(hosted.NODE_ENV).toBe("production");
  });

  it("refuses a live-mode Stripe key in every environment, production included", () => {
    for (const env of [LOCAL, { ...LOCAL, NODE_ENV: "production" }, HOSTED]) {
      expect(errorOf(() => parseServerEnv({ ...env, STRIPE_SECRET_KEY: LIVE_KEY }))).toMatch(/STRIPE_SECRET_KEY/);
    }
  });

  it("on Vercel, refuses local database hosts", () => {
    for (const host of ["127.0.0.1:5433", "localhost:5433", "[::1]:5432"]) {
      const message = errorOf(() => parseServerEnv({ ...HOSTED, DATABASE_URL: `postgresql://u:p@${host}/gym` }));
      expect(message).toMatch(/DATABASE_URL/);
    }
  });

  it("on Vercel, requires TLS to Redis", () => {
    const message = errorOf(() =>
      parseServerEnv({ ...HOSTED, REDIS_URL: `redis://default:${SECRET_MARKER}@redis.example.invalid:6379` }),
    );
    expect(message).toMatch(/REDIS_URL/);
  });

  it("local `next build` (NODE_ENV=production without VERCEL_ENV) still accepts the Docker services", () => {
    expect(() => parseServerEnv({ ...LOCAL, NODE_ENV: "production" })).not.toThrow();
  });

  it("rejects an unknown VERCEL_ENV value", () => {
    expect(errorOf(() => parseServerEnv({ ...HOSTED, VERCEL_ENV: "staging" }))).toMatch(/VERCEL_ENV/);
  });

  it("never echoes values in its error messages", () => {
    const messages = [
      errorOf(() => parseServerEnv({ ...HOSTED, REDIS_URL: `redis://default:${SECRET_MARKER}@redis.example.invalid:6379` })),
      errorOf(() => parseServerEnv({ ...HOSTED, DATABASE_URL: `postgresql://u:${SECRET_MARKER}@localhost:5432/gym` })),
      errorOf(() => parseServerEnv({ ...HOSTED, STRIPE_SECRET_KEY: LIVE_KEY })),
      errorOf(() => parseServerEnv({ ...HOSTED, GATE_TOKEN_SECRET: SECRET_MARKER.slice(0, 10) })),
    ];
    for (const message of messages) {
      expect(message).not.toContain(SECRET_MARKER);
      expect(message).not.toContain(SECRET_MARKER.slice(0, 10));
      expect(message).not.toContain(LIVE_KEY);
    }
  });
});

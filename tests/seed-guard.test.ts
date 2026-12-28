import { describe, expect, it } from "vitest";
import { assertSeedTarget, DEV_SEED_PASSWORD } from "../scripts/seed-guard";

const DEV = "postgresql://u:p@127.0.0.1:5433/gym";
const TEST = "postgresql://u:p@127.0.0.1:5433/gym_test";
const NEON_HOST = "ep-demo-123456.eu-central-1.aws.neon.tech";
const NEON = `postgresql://u:p@${NEON_HOST}/neondb?sslmode=require`;
const STRONG = "Demo-Only-Pass-For-Tests-42";
const OWNER = "Owner-Only-Pass-For-Tests-43";

describe("db:seed guard: hosted demo opt-in", () => {
  it("refuses a hosted database without the opt-in", () => {
    expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: NEON, password: STRONG })).toThrow(
      /non-local host/,
    );
  });

  it("refuses when SEED_REMOTE_HOST does not match the DATABASE_URL host exactly", () => {
    for (const remoteHost of ["ep-other-999999.eu-central-1.aws.neon.tech", "neon.tech", `${NEON_HOST}.evil.test`, NEON_HOST.toUpperCase(), ""]) {
      expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: NEON, remoteHost, password: STRONG })).toThrow(
        /does not match/,
      );
    }
  });

  it("refuses a missing, short or default password", () => {
    for (const password of [undefined, "", "short-pass", "x".repeat(15)]) {
      expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: NEON, remoteHost: NEON_HOST, password })).toThrow(
        /at least 16 characters/,
      );
    }
    // The documented dev password, padded or not, is never accepted remotely.
    expect(DEV_SEED_PASSWORD.length).toBeLessThan(16);
    expect(() =>
      assertSeedTarget({ nodeEnv: "development", databaseUrl: NEON, remoteHost: NEON_HOST, password: DEV_SEED_PASSWORD }),
    ).toThrow(/SEED_PASSWORD|dev password/);
  });

  it("requires a strong owner password that differs from the members' password", () => {
    const attempt = (ownerPassword: string | undefined) => () =>
      assertSeedTarget({ nodeEnv: "development", databaseUrl: NEON, remoteHost: NEON_HOST, password: STRONG, ownerPassword });
    for (const weak of [undefined, "", "x".repeat(15), DEV_SEED_PASSWORD]) {
      expect(attempt(weak)).toThrow(/SEED_OWNER_PASSWORD/);
    }
    expect(attempt(STRONG)).toThrow(/must differ/);
    expect(attempt(STRONG)).toThrow(expect.objectContaining({ message: expect.not.stringContaining(STRONG) }));
  });

  it("the opt-in never overrides production or the test database", () => {
    expect(() =>
      assertSeedTarget({ nodeEnv: "production", databaseUrl: NEON, remoteHost: NEON_HOST, password: STRONG }),
    ).toThrow(/NODE_ENV=production/);
    const neonTest = `postgresql://u:p@${NEON_HOST}/neondb_test?sslmode=require`;
    expect(() =>
      assertSeedTarget({ nodeEnv: "development", databaseUrl: neonTest, remoteHost: NEON_HOST, password: STRONG }),
    ).toThrow(/test database/);
  });

  it("allows a hosted database with a matching opt-in and two strong passwords, and never echoes them", () => {
    const mode = assertSeedTarget({
      nodeEnv: "development",
      databaseUrl: NEON,
      remoteHost: NEON_HOST,
      password: STRONG,
      ownerPassword: OWNER,
    });
    expect(mode).toEqual({ mode: "remote", host: NEON_HOST, password: STRONG, ownerPassword: OWNER });

    for (const attempt of [
      () => assertSeedTarget({ nodeEnv: "development", databaseUrl: NEON, remoteHost: "wrong.example", password: STRONG }),
      () => assertSeedTarget({ nodeEnv: "production", databaseUrl: NEON, remoteHost: NEON_HOST, password: STRONG }),
    ]) {
      expect(attempt).toThrow(expect.objectContaining({ message: expect.not.stringContaining(STRONG) }));
    }
  });

  it("a local database stays local mode even if the opt-in variables are set", () => {
    expect(assertSeedTarget({ nodeEnv: "development", databaseUrl: DEV, remoteHost: NEON_HOST, password: STRONG })).toEqual({
      mode: "local",
    });
  });
});

describe("db:seed guard", () => {
  it("allows the local dev database", () => {
    expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: DEV, testDatabaseUrl: TEST })).not.toThrow();
    expect(() => assertSeedTarget({ nodeEnv: undefined, databaseUrl: "postgresql://u:p@localhost:5433/gym" })).not.toThrow();
  });

  it("refuses production", () => {
    expect(() => assertSeedTarget({ nodeEnv: "production", databaseUrl: DEV })).toThrow(/NODE_ENV=production/);
  });

  it("refuses any non-local host, including look-alikes", () => {
    for (const host of ["db.example.com", "10.0.0.5", "127.0.0.1.evil.test", "localhost.evil.test", "[::1]"]) {
      expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: `postgresql://u:p@${host}:5432/gym` })).toThrow(
        /non-local host/,
      );
    }
  });

  it("refuses the test database, by URL match and by _test name", () => {
    expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: TEST, testDatabaseUrl: TEST })).toThrow(
      /test database/,
    );
    // Even if TEST_DATABASE_URL is not set, a *_test database is never seeded.
    expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: TEST })).toThrow(/test database/);
    // Same database reached through the other local spelling of the host.
    expect(() =>
      assertSeedTarget({
        nodeEnv: "development",
        databaseUrl: "postgresql://u:p@localhost:5433/gym",
        testDatabaseUrl: "postgresql://u:p@127.0.0.1:5433/gym",
      }),
    ).toThrow(/test database/);
  });

  it("never puts credentials in its error messages", () => {
    for (const databaseUrl of [
      "postgresql://admin:s3cr3t-pass@db.example.com:5432/gym",
      "postgresql://admin:s3cr3t-pass@127.0.0.1:5433/gym_test",
    ]) {
      try {
        assertSeedTarget({ nodeEnv: "development", databaseUrl });
        expect.unreachable();
      } catch (error) {
        expect(String((error as Error).message)).not.toContain("s3cr3t-pass");
      }
    }
    expect(() => assertSeedTarget({ nodeEnv: "development", databaseUrl: "not a url s3cr3t-pass" })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("s3cr3t-pass") }),
    );
  });
});

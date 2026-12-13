import { describe, expect, it } from "vitest";
import { assertSeedTarget } from "../scripts/seed-guard";

const DEV = "postgresql://u:p@127.0.0.1:5433/gym";
const TEST = "postgresql://u:p@127.0.0.1:5433/gym_test";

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

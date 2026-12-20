// Pure checks for scripts/seed.ts, kept separate so they can be unit-tested without a database.

export type SeedTarget = {
  nodeEnv: string | undefined;
  databaseUrl: string;
  testDatabaseUrl?: string | undefined;
};

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

function locate(url: string) {
  const parsed = new URL(url); // an invalid URL throws "Invalid URL" without echoing the value
  return { host: parsed.hostname, port: parsed.port || "5432", database: parsed.pathname.replace(/^\//, "") };
}

/**
 * Throws unless it is safe to seed: not production, a local database host, and never the
 * test database (the one the Vitest suite truncates). Messages name hosts and databases only,
 * never credentials.
 */
export function assertSeedTarget({ nodeEnv, databaseUrl, testDatabaseUrl }: SeedTarget): void {
  if (nodeEnv === "production") {
    throw new Error("Refusing to run db:seed when NODE_ENV=production.");
  }

  const target = locate(databaseUrl);
  if (!LOCAL_HOSTS.has(target.host)) {
    throw new Error(`Refusing to run db:seed against non-local host "${target.host}".`);
  }
  if (target.database.endsWith("_test")) {
    throw new Error(`Refusing to run db:seed against test database "${target.database}".`);
  }
  if (testDatabaseUrl) {
    const test = locate(testDatabaseUrl);
    if (test.database === target.database && test.port === target.port) {
      throw new Error(`Refusing to run db:seed: DATABASE_URL points at the test database "${test.database}".`);
    }
  }
}

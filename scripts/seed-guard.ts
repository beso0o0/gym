// Pure checks for scripts/seed.ts, kept separate so they can be unit-tested without a database.

/** Documented local-only password of the seeded accounts. Never accepted for a remote database. */
export const DEV_SEED_PASSWORD = "GymDevPass123!";

/** Minimum length of the password given for a remote (hosted demo) seed. */
export const REMOTE_SEED_PASSWORD_MIN = 16;

export type SeedTarget = {
  nodeEnv: string | undefined;
  databaseUrl: string;
  testDatabaseUrl?: string | undefined;
  /**
   * Explicit opt-in for a non-local database: must equal DATABASE_URL's hostname exactly.
   * Unset = local only (the default).
   */
  remoteHost?: string | undefined;
  /** Password for the seeded accounts. Required with remoteHost; ignored for a local database. */
  password?: string | undefined;
};

export type SeedMode = { mode: "local" } | { mode: "remote"; host: string; password: string };

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

function locate(url: string) {
  const parsed = new URL(url); // an invalid URL throws "Invalid URL" without echoing the value
  return { host: parsed.hostname, port: parsed.port || "5432", database: parsed.pathname.replace(/^\//, "") };
}

/**
 * Throws unless it is safe to seed: not production, never the test database (the one the Vitest
 * suite truncates), and a local database host unless the remote opt-in matches the target host
 * and comes with a strong, non-default password. Messages name hosts and databases only, never
 * credentials or the password.
 */
export function assertSeedTarget({ nodeEnv, databaseUrl, testDatabaseUrl, remoteHost, password }: SeedTarget): SeedMode {
  if (nodeEnv === "production") {
    throw new Error("Refusing to run db:seed when NODE_ENV=production.");
  }

  const target = locate(databaseUrl);
  if (target.database.endsWith("_test")) {
    throw new Error(`Refusing to run db:seed against test database "${target.database}".`);
  }
  if (testDatabaseUrl) {
    const test = locate(testDatabaseUrl);
    if (test.database === target.database && test.port === target.port) {
      throw new Error(`Refusing to run db:seed: DATABASE_URL points at the test database "${test.database}".`);
    }
  }

  if (LOCAL_HOSTS.has(target.host)) return { mode: "local" };

  if (remoteHost === undefined) {
    throw new Error(
      `Refusing to run db:seed against non-local host "${target.host}". To seed a hosted demo database on purpose, set SEED_REMOTE_HOST to that exact host and SEED_PASSWORD.`,
    );
  }
  if (remoteHost !== target.host) {
    throw new Error(`Refusing to run db:seed: SEED_REMOTE_HOST does not match the DATABASE_URL host "${target.host}".`);
  }
  if (password === undefined || password.length < REMOTE_SEED_PASSWORD_MIN) {
    throw new Error(`Refusing to run db:seed remotely: SEED_PASSWORD must be at least ${REMOTE_SEED_PASSWORD_MIN} characters.`);
  }
  if (password === DEV_SEED_PASSWORD) {
    throw new Error("Refusing to run db:seed remotely with the documented local dev password.");
  }
  return { mode: "remote", host: target.host, password };
}

// Runs once before the suite: waits for the test database, then applies migrations.
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { parseTestEnv } from "../lib/env";
import { pgErrorCode } from "../lib/data/errors";

// Right after Docker Desktop (re)starts, Postgres can still be in crash recovery and the
// published port can accept a TCP connection and then drop it. These codes mean "not ready yet".
const NOT_READY = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
  "CONNECT_TIMEOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "57P03", // cannot_connect_now: "the database system is starting up"
]);

async function waitForDatabase(url: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const probe = postgres(url, { max: 1, connect_timeout: 5, onnotice: () => {} });
    try {
      await probe`select 1`;
      return;
    } catch (error) {
      const code = pgErrorCode(error);
      if (!code || !NOT_READY.has(code) || Date.now() >= deadline) throw error;
      console.warn(`[global-setup] test database not ready (${code}); retrying...`);
    } finally {
      await probe.end({ timeout: 2 });
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

export async function setup() {
  const { TEST_DATABASE_URL } = parseTestEnv();
  await waitForDatabase(TEST_DATABASE_URL);

  const client = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle({ client }), { migrationsFolder: "./drizzle" });
  } finally {
    await client.end();
  }
}

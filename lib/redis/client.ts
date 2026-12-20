import "server-only";
import { Redis } from "ioredis";
import { env } from "@/lib/env";

/**
 * Fail-fast settings: a dead or slow Redis must cost a request at most a few hundred ms, never a
 * hang. Every caller goes through tryRedis() (./safe.ts), which turns any failure into a fallback.
 * - commandTimeout: a command with no reply within 200ms rejects.
 * - enableOfflineQueue false: while disconnected, commands reject at once instead of queueing.
 * - maxRetriesPerRequest 1: a command is retried at most once across a reconnect.
 * - retryStrategy: keep reconnecting in the background, capped at 2s between attempts.
 */
export function createRedisClient(url: string): Redis {
  const client = new Redis(url, {
    commandTimeout: 200,
    connectTimeout: 500,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2_000),
  });
  // Without a listener ioredis reports "Unhandled error event". Name only: messages can hold the URL.
  let lastLogged = 0;
  client.on("error", (error: unknown) => {
    const now = Date.now();
    if (now - lastLogged < 60_000) return;
    lastLogged = now;
    console.warn("[redis] connection error:", error instanceof Error ? error.name : typeof error);
  });
  // With lazyConnect and no offline queue, nothing would ever trigger the first connect.
  client.connect().catch(() => {});
  return client;
}

// One client across dev hot reloads, like db/index.ts.
const globalForRedis = globalThis as unknown as { redisClient?: Redis };

let client: Redis | undefined = globalForRedis.redisClient;

export function getRedis(): Redis {
  if (!client) {
    client = createRedisClient(env.REDIS_URL);
    if (env.NODE_ENV !== "production") globalForRedis.redisClient = client;
  }
  return client;
}

/** Tests only: swap the client (e.g. for one pointed at a closed port). Returns the previous one. */
export function setRedisClientForTests(next: Redis): Redis | undefined {
  if (env.NODE_ENV === "production") throw new Error("setRedisClientForTests is for tests only");
  const previous = client;
  client = next;
  globalForRedis.redisClient = next;
  return previous;
}

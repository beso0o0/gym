import type { Redis } from "ioredis";
import { createRedisClient, setRedisClientForTests } from "@/lib/redis/client";

/**
 * The app client has no offline queue, so commands sent before the connection is ready fail
 * (and the app falls back to Postgres). Tests that need Redis wait for "ready" first.
 */
export async function waitForRedis(client: Redis, timeoutMs = 5_000): Promise<void> {
  if (client.status === "ready") return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("test Redis not ready")), timeoutMs);
    client.once("ready", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Runs fn with the app's Redis client replaced by one pointed at a closed port (a dead Redis),
 * then restores the real client.
 */
export async function withRedisDown<T>(fn: () => Promise<T>): Promise<T> {
  const dead = createRedisClient("redis://127.0.0.1:1");
  const previous = setRedisClientForTests(dead);
  try {
    return await fn();
  } finally {
    dead.disconnect();
    if (previous) setRedisClientForTests(previous);
  }
}

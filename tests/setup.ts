// Runs in every test file. DATABASE_URL points at the test database here (see vitest.config.ts).
import "./support/test-env"; // must stay first: points REDIS_URL at the test Redis database
import { afterAll, beforeAll, beforeEach } from "vitest";
import { pgClient } from "@/db";
import { getRedis } from "@/lib/redis/client";
import { waitForRedis } from "./support/redis";

beforeAll(async () => {
  await waitForRedis(getRedis());
});

beforeEach(async () => {
  await pgClient`TRUNCATE membership_events, stripe_events, payments, check_ins, idempotency_keys, bookings, gym_classes, memberships, sessions, users RESTART IDENTITY CASCADE`;
  await getRedis().flushdb();
});

afterAll(async () => {
  await pgClient.end();
  delete (globalThis as { pgClient?: unknown }).pgClient;
  getRedis().disconnect();
  delete (globalThis as { redisClient?: unknown }).redisClient;
});

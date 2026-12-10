// Runs in every test file. DATABASE_URL points at the test database here (see vitest.config.ts).
import { afterAll, beforeEach } from "vitest";
import { pgClient } from "@/db";

beforeEach(async () => {
  await pgClient`TRUNCATE idempotency_keys, bookings, gym_classes, memberships, sessions, users RESTART IDENTITY CASCADE`;
});

afterAll(async () => {
  await pgClient.end();
  delete (globalThis as { pgClient?: unknown }).pgClient;
});

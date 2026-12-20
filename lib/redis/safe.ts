import "server-only";
import type { Redis } from "ioredis";
import { getRedis } from "./client";

/**
 * Runs a Redis operation; on any failure (down, timeout, bad reply) returns `fallback` instead.
 * Redis is a fast path only, so no Redis error may ever reach a caller or a client response.
 */
export async function tryRedis<T, F>(fn: (redis: Redis) => Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await fn(getRedis());
  } catch {
    return fallback;
  }
}

/** Marker returned by tryRedis callers when Redis could not answer. */
export const REDIS_UNAVAILABLE = Symbol("redis-unavailable");

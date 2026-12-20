import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

/**
 * Pool settings for serverless (Vercel Fluid) in front of Neon's pooled endpoint (PgBouncer,
 * transaction mode), and for local Docker Postgres:
 * - prepare false: named prepared statements are not safe across PgBouncer transaction mode.
 * - max: per function instance; the pooler multiplexes many instances onto the compute.
 * - idle_timeout: close idle connections quickly so the Neon compute can scale to zero.
 * - connect_timeout: a suspended Neon compute can take a few seconds to wake.
 * All advisory locks in the app are transaction-scoped, so transaction pooling is safe.
 */
const PRODUCTION_POOL_MAX = 5;
const LOCAL_POOL_MAX = 10;

// Reuse one connection pool across dev hot reloads.
const globalForDb = globalThis as unknown as { pgClient?: postgres.Sql };

export const pgClient =
  globalForDb.pgClient ??
  postgres(env.DATABASE_URL, {
    max: env.NODE_ENV === "production" ? PRODUCTION_POOL_MAX : LOCAL_POOL_MAX,
    prepare: false,
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    connect_timeout: 10,
  });
if (env.NODE_ENV !== "production") globalForDb.pgClient = pgClient;

export const db = drizzle({ client: pgClient, schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

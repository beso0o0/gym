import { z } from "zod";

// Single place that reads process.env. Parsed at import so a bad config fails fast.
// Not marked "server-only" because tooling (drizzle-kit, vitest config) imports it;
// the window guard keeps it out of client bundles at runtime.
if (typeof window !== "undefined") {
  throw new Error("lib/env must not be imported in client code");
}

const postgresUrl = z
  .url()
  .refine((u) => u.startsWith("postgres://") || u.startsWith("postgresql://"), "must be a postgres URL");

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: postgresUrl,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

function formatIssues(error: z.ZodError): string {
  // Names and messages only. Never echo values.
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

const parsed = serverEnvSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment: ${formatIssues(parsed.error)}`);
}

export const env: ServerEnv = parsed.data;

const testEnvSchema = z
  .object({ DATABASE_URL: postgresUrl, TEST_DATABASE_URL: postgresUrl })
  .refine((e) => e.DATABASE_URL !== e.TEST_DATABASE_URL, {
    message: "must differ from DATABASE_URL",
    path: ["TEST_DATABASE_URL"],
  });

/** Used by vitest.config.ts only. Refuses to run tests against the app database. */
export function parseTestEnv(source: NodeJS.ProcessEnv = process.env) {
  const result = testEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid test environment: ${formatIssues(result.error)}`);
  }
  return result.data;
}

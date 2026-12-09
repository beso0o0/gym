import "server-only";
import type { z } from "zod";
import { AuthError } from "@/lib/auth";
import { DomainError, type DomainErrorCode } from "@/lib/data/errors";

export type ActionError =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "INVALID_CREDENTIALS"
  | "EMAIL_TAKEN"
  | "INTERNAL"
  | DomainErrorCode;

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError; issues?: string[] };

export const ok = <T>(data: T): ActionResult<T> => ({ ok: true, data });
export const fail = (error: ActionError, issues?: string[]): ActionResult<never> =>
  issues ? { ok: false, error, issues } : { ok: false, error };

/** Accepts a plain object or FormData (dropping Next's internal `$ACTION_*` fields). */
function toPlainInput(raw: unknown): unknown {
  if (raw instanceof FormData) {
    return Object.fromEntries([...raw.entries()].filter(([key]) => !key.startsWith("$ACTION")));
  }
  return raw;
}

export function parseInput<S extends z.ZodType>(
  schema: S,
  raw: unknown,
): { ok: true; data: z.infer<S> } | { ok: false; result: ActionResult<never> } {
  const parsed = schema.safeParse(toPlainInput(raw));
  if (parsed.success) return { ok: true, data: parsed.data };
  // Paths and messages only. Never echo submitted values.
  const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  return { ok: false, result: fail("INVALID_INPUT", issues) };
}

/** Maps auth and domain errors to results. Unknown errors become INTERNAL with no details leaked. */
export async function runAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AuthError || error instanceof DomainError) return fail(error.code);
    console.error("[action] unexpected error:", error instanceof Error ? error.name : typeof error);
    return fail("INTERNAL");
  }
}

/** Postgres error code (e.g. 23505 unique_violation), if any. Drizzle may wrap it in `cause`. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

import "server-only";
import Stripe from "stripe";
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

const KEY_LIKE = /(?:sk|rk|pk)_(?:test|live)_|whsec_/i;
const SAFE_TOKEN = /^[A-Za-z0-9_.-]{1,80}$/;

/** Keeps a short identifier, or drops it. Anything key-like or free-form is never logged. */
function safeToken(value: unknown): string | undefined {
  if (typeof value !== "string" || !SAFE_TOKEN.test(value) || KEY_LIKE.test(value)) return undefined;
  return value;
}

/**
 * One-line description of an unexpected error for the server log: the error class, plus Stripe's
 * `type` and `code` for Stripe errors. Never the message, cause, raw payload or headers: those can
 * carry request data, and Stripe messages can echo parameters.
 */
export function describeUnexpectedError(error: unknown): string {
  if (!(error instanceof Error)) return `non-error (${typeof error})`;
  const parts = [`class=${safeToken(error.constructor?.name) ?? "[unnamed]"}`];
  if (error instanceof Stripe.errors.StripeError) {
    parts.push(`stripe_type=${safeToken(error.type) ?? "-"}`, `stripe_code=${safeToken(error.code) ?? "-"}`);
  }
  return parts.join(" ");
}

/** Maps auth and domain errors to results. Unknown errors become INTERNAL with no details leaked. */
export async function runAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AuthError || error instanceof DomainError) return fail(error.code);
    console.error(`[action] unexpected error: ${describeUnexpectedError(error)}`);
    return fail("INTERNAL");
  }
}

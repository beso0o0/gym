export const DOMAIN_ERROR_CODES = [
  "NOT_FOUND",
  "CONFLICT",
  "CLASS_FULL",
  "BOOKING_LIMIT",
  "INVALID_STATE",
  "MEMBERSHIP_REQUIRED",
  "CANCELLATION_CLOSED",
  "RENEWAL_NOT_OPEN",
  "RATE_LIMITED",
] as const;
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/** Thrown by the data layer. "Not found" also covers "exists but not yours". */
export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode) {
    super(code);
    this.name = "DomainError";
  }
}

export const PG_UNIQUE_VIOLATION = "23505";

/** Postgres error code (e.g. 23505 unique_violation), if any. Drizzle may wrap it in `cause`. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

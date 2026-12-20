import { z } from "zod";

export const GATE_ERRORS = [
  "INVALID_TOKEN",
  "EXPIRED",
  "REPLAYED",
  "NO_ACTIVE_MEMBERSHIP",
  "FROZEN",
  "COOLDOWN",
  "RATE_LIMITED",
] as const;
export type GateError = (typeof GATE_ERRORS)[number];

/**
 * The gate endpoint's response body for an authorised staff request. Only a successful scan carries
 * member data (name and plan end date, ISO string); errors carry the code alone.
 */
export const gateResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    member: z.object({ name: z.string() }),
    membership: z.object({ endsAt: z.iso.datetime() }),
  }),
  z.object({ ok: z.literal(false), error: z.enum(GATE_ERRORS) }),
]);
export type GateResult = z.infer<typeof gateResultSchema>;

export const gateFail = (error: GateError): GateResult => ({ ok: false, error });

/** HTTP status for each outcome. */
export const GATE_STATUS: Record<GateError, number> = {
  INVALID_TOKEN: 400,
  EXPIRED: 400,
  REPLAYED: 409,
  COOLDOWN: 409,
  NO_ACTIVE_MEMBERSHIP: 422,
  FROZEN: 422,
  RATE_LIMITED: 429,
};

/** Request body. strictObject: unknown keys are rejected. */
export const gateCheckInBodySchema = z.strictObject({ token: z.string().min(1).max(512) });
export type GateCheckInBody = z.infer<typeof gateCheckInBodySchema>;

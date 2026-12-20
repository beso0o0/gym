import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * Member check-in tokens: `v1.<payload>.<signature>`, both parts base64url.
 * payload  = JSON { u: userId, e: expiry (unix seconds), n: 16-byte random nonce }
 * signature = HMAC-SHA256(secret, "v1.<payload>")
 * Pure module (no env, no I/O) so rotation and expiry are testable with explicit keys and clocks.
 */
export const GATE_TOKEN_TTL_SECONDS = 60;
/** Tolerated clock difference between the issuing and the verifying server. */
const CLOCK_SKEW_SECONDS = 5;
const VERSION = "v1";
export const GATE_TOKEN_MAX_LENGTH = 512;

const b64url = /^[A-Za-z0-9_-]+$/;
const tokenShape = z
  .string()
  .max(GATE_TOKEN_MAX_LENGTH)
  .regex(/^v1\.[A-Za-z0-9_-]{1,400}\.[A-Za-z0-9_-]{43}$/);

const payloadSchema = z.strictObject({
  u: z.uuid(),
  e: z.number().int().positive(),
  n: z.string().regex(b64url).length(22), // 16 bytes base64url
});
export type GateTokenPayload = z.infer<typeof payloadSchema>;

export type GateSecrets = {
  current: string;
  previous?: string;
  /** The previous secret is accepted only strictly before this instant. */
  previousUntil?: Date;
};

export type VerifyResult = { ok: true; payload: GateTokenPayload } | { ok: false; error: "INVALID_TOKEN" | "EXPIRED" };

function sign(signingInput: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(signingInput).digest();
}

export function signGateToken(
  userId: string,
  secret: string,
  now: Date = new Date(),
): { token: string; expiresAt: Date; nonce: string } {
  const e = Math.floor(now.getTime() / 1000) + GATE_TOKEN_TTL_SECONDS;
  const n = randomBytes(16).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ u: userId, e, n })).toString("base64url");
  const signingInput = `${VERSION}.${payload}`;
  const signature = sign(signingInput, secret).toString("base64url");
  return { token: `${signingInput}.${signature}`, expiresAt: new Date(e * 1000), nonce: n };
}

/** Tampered, wrong-key, malformed -> INVALID_TOKEN. Validly signed but past expiry -> EXPIRED. */
export function verifyGateToken(token: unknown, secrets: GateSecrets, now: Date = new Date()): VerifyResult {
  const shape = tokenShape.safeParse(token);
  if (!shape.success) return { ok: false, error: "INVALID_TOKEN" };

  const lastDot = shape.data.lastIndexOf(".");
  const signingInput = shape.data.slice(0, lastDot);
  const given = Buffer.from(shape.data.slice(lastDot + 1), "base64url");
  if (given.length !== 32) return { ok: false, error: "INVALID_TOKEN" };

  const keys = [secrets.current];
  if (secrets.previous && secrets.previousUntil && now.getTime() < secrets.previousUntil.getTime()) {
    keys.push(secrets.previous);
  }
  // Constant-time comparison per key; equal lengths are guaranteed (32-byte HMAC digests).
  const valid = keys.some((key) => timingSafeEqual(sign(signingInput, key), given));
  if (!valid) return { ok: false, error: "INVALID_TOKEN" };

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(signingInput.slice(VERSION.length + 1), "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "INVALID_TOKEN" };
  }
  const payload = payloadSchema.safeParse(decoded);
  if (!payload.success) return { ok: false, error: "INVALID_TOKEN" };

  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (payload.data.e <= nowSeconds) return { ok: false, error: "EXPIRED" };
  // A validly signed token can never claim a longer life than we issue.
  if (payload.data.e > nowSeconds + GATE_TOKEN_TTL_SECONDS + CLOCK_SKEW_SECONDS) {
    return { ok: false, error: "INVALID_TOKEN" };
  }
  return { ok: true, payload: payload.data };
}

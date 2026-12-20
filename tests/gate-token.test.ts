import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GATE_TOKEN_TTL_SECONDS, signGateToken, verifyGateToken } from "@/lib/gate/token";

const CURRENT = "current-secret-for-tests-0123456789abcdef";
const PREVIOUS = "previous-secret-for-tests-0123456789abcdef";
const OTHER = "some-other-secret-for-tests-0123456789abcd";
const NOW = new Date("2026-12-19T10:00:00Z");
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

/** Re-encodes the payload part, keeping the original signature. */
function withPayload(token: string, mutate: (p: Record<string, unknown>) => void): string {
  const [v, payload, sig] = token.split(".");
  const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  mutate(decoded);
  return `${v}.${Buffer.from(JSON.stringify(decoded)).toString("base64url")}.${sig}`;
}

describe("gate token signing and verification", () => {
  const userId = randomUUID();

  it("accepts a fresh token and returns its payload", () => {
    const { token, nonce, expiresAt } = signGateToken(userId, CURRENT, NOW);
    const result = verifyGateToken(token, { current: CURRENT }, NOW);
    expect(result).toEqual({ ok: true, payload: { u: userId, e: expiresAt.getTime() / 1000, n: nonce } });
    expect(expiresAt.getTime() - NOW.getTime()).toBe(GATE_TOKEN_TTL_SECONDS * 1000);
  });

  it("rejects a tampered payload (other user id, longer expiry) as INVALID_TOKEN", () => {
    const { token } = signGateToken(userId, CURRENT, NOW);
    const otherUser = withPayload(token, (p) => (p.u = randomUUID()));
    const longer = withPayload(token, (p) => (p.e = (p.e as number) + 3600));
    expect(verifyGateToken(otherUser, { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
    expect(verifyGateToken(longer, { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
  });

  it("rejects a tampered signature", () => {
    const { token } = signGateToken(userId, CURRENT, NOW);
    const last = token.at(-2) === "A" ? "B" : "A";
    const flipped = `${token.slice(0, -2)}${last}${token.at(-1)}`;
    expect(verifyGateToken(flipped, { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
  });

  it("rejects a token signed with a wrong secret", () => {
    const { token } = signGateToken(userId, OTHER, NOW);
    expect(verifyGateToken(token, { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
  });

  it("rejects an expired token as EXPIRED (at and after expiry)", () => {
    const { token } = signGateToken(userId, CURRENT, NOW);
    expect(verifyGateToken(token, { current: CURRENT }, later(GATE_TOKEN_TTL_SECONDS - 1)).ok).toBe(true);
    expect(verifyGateToken(token, { current: CURRENT }, later(GATE_TOKEN_TTL_SECONDS))).toEqual({
      ok: false,
      error: "EXPIRED",
    });
    expect(verifyGateToken(token, { current: CURRENT }, later(3600))).toEqual({ ok: false, error: "EXPIRED" });
  });

  it("rejects a validly signed token whose expiry is further out than we ever issue", () => {
    // Signed "in the future": as if the issuing clock were 10 minutes ahead.
    const { token } = signGateToken(userId, CURRENT, later(600));
    expect(verifyGateToken(token, { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
  });

  it("accepts the previous secret strictly before PREVIOUS_UNTIL, and rejects it from then on", () => {
    const { token } = signGateToken(userId, PREVIOUS, NOW);
    const secrets = { current: CURRENT, previous: PREVIOUS, previousUntil: later(30) };
    expect(verifyGateToken(token, secrets, later(29)).ok).toBe(true);
    expect(verifyGateToken(token, secrets, later(30))).toEqual({ ok: false, error: "INVALID_TOKEN" });
    // Without a cut-off the previous secret is never accepted.
    expect(verifyGateToken(token, { current: CURRENT, previous: PREVIOUS }, NOW)).toEqual({
      ok: false,
      error: "INVALID_TOKEN",
    });
    // The current secret keeps working during the rotation.
    expect(verifyGateToken(signGateToken(userId, CURRENT, NOW).token, secrets, NOW).ok).toBe(true);
  });

  it("rejects malformed, oversized and non-string input without throwing", () => {
    const { token } = signGateToken(userId, CURRENT, NOW);
    const bad: unknown[] = [
      "",
      "v1",
      "v1..",
      token.replace(/^v1/, "v2"),
      `${token}.extra`,
      `${token}=`,
      "v1.<script>alert(1)</script>.AAAA",
      `v1.${"A".repeat(600)}.${"A".repeat(43)}`,
      "' OR 1=1 --",
      null,
      42,
      { token },
      ["v1", "a", "b"],
    ];
    for (const input of bad) {
      expect(verifyGateToken(input, { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
    }
  });

  it("rejects a correctly signed payload that is not valid JSON or has the wrong shape", async () => {
    const { createHmac } = await import("node:crypto");
    const forge = (payloadText: string) => {
      const payload = Buffer.from(payloadText).toString("base64url");
      const sig = createHmac("sha256", CURRENT).update(`v1.${payload}`).digest("base64url");
      return `v1.${payload}.${sig}`;
    };
    const e = Math.floor(NOW.getTime() / 1000) + 30;
    for (const text of [
      "not json",
      JSON.stringify({ u: "not-a-uuid", e, n: "A".repeat(22) }),
      JSON.stringify({ u: userId, e, n: "short" }),
      JSON.stringify({ u: userId, e, n: "A".repeat(22), role: "ADMIN" }),
    ]) {
      expect(verifyGateToken(forge(text), { current: CURRENT }, NOW)).toEqual({ ok: false, error: "INVALID_TOKEN" });
    }
  });
});

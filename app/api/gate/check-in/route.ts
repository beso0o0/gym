import { ROLE } from "@/db/schema";
import { AuthError, requireRole } from "@/lib/auth";
import { performGateCheckIn } from "@/lib/gate/check-in";
import { clientIpFrom } from "@/lib/gate/client-ip";
import { gateTrustedProxyHops } from "@/lib/gate/config";
import { GATE_STATUS, gateCheckInBodySchema, gateFail, type GateResult } from "@/lib/gate/result";

type ErrorBody = { ok: false; error: "UNAUTHENTICATED" | "FORBIDDEN" | "INTERNAL" };

const MAX_BODY_BYTES = 2_048;

function json(body: GateResult | ErrorBody, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/gate/check-in — called by a scanning device signed in as TRAINER or ADMIN.
 * Order: session -> role -> request checks -> Zod body -> gate flow (lib/gate/check-in.ts).
 * Responses never contain internal error details; Redis failures never surface here at all.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const staff = await requireRole(ROLE.TRAINER, ROLE.ADMIN);

    // CSRF defence on top of SameSite=Lax: a cross-site page cannot send application/json
    // without a CORS preflight, and a present Origin must be our own.
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) return json(gateFail("INVALID_TOKEN"), 400);
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== new URL(request.url).origin) return json({ ok: false, error: "FORBIDDEN" }, 403);

    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(gateFail("INVALID_TOKEN"), 400);
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json(gateFail("INVALID_TOKEN"), 400);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json(gateFail("INVALID_TOKEN"), 400);
    }
    const body = gateCheckInBodySchema.safeParse(raw);
    if (!body.success) return json(gateFail("INVALID_TOKEN"), 400);

    const result = await performGateCheckIn(
      staff,
      body.data.token,
      clientIpFrom(request.headers, gateTrustedProxyHops),
    );
    return json(result, result.ok ? 200 : GATE_STATUS[result.error]);
  } catch (error) {
    if (error instanceof AuthError) {
      return error.code === "UNAUTHENTICATED"
        ? json({ ok: false, error: "UNAUTHENTICATED" }, 401)
        : json({ ok: false, error: "FORBIDDEN" }, 403);
    }
    console.error("[gate] unexpected error:", error instanceof Error ? error.name : typeof error);
    return json({ ok: false, error: "INTERNAL" }, 500);
  }
}

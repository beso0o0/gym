import { z } from "zod";
import { env } from "@/lib/env";
import { constructStripeEvent } from "@/lib/payments/stripe";
import { applyStripeEvent } from "@/lib/payments/webhook";

const MAX_BODY_BYTES = 1_048_576;
const signatureHeaderSchema = z.string().min(1).max(4_096);

function json(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/stripe/webhook. Public by design: there is no session; the caller is authenticated by
 * the Stripe-Signature HMAC over the raw body (documented exception to "session, then role").
 * Order: raw body -> signature header (Zod) -> verify -> livemode guard -> apply. Nothing is written before the
 * signature checks out. Logs never contain payloads, card data or secrets: event id and type only.
 */
export async function POST(request: Request): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
  }
  const raw = await request.text(); // exact bytes Stripe signed; never re-serialise before verifying
  if (raw.length > MAX_BODY_BYTES) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);

  const signature = signatureHeaderSchema.safeParse(request.headers.get("stripe-signature"));
  if (!signature.success) return json({ error: "INVALID_SIGNATURE" }, 400);

  let event;
  try {
    event = constructStripeEvent(raw, signature.data);
  } catch {
    return json({ error: "INVALID_SIGNATURE" }, 400);
  }

  // Outside production only test-mode events are acted on: a live event here means a live endpoint
  // is pointed at a dev/test deployment. 400 so it shows as failing in the Stripe dashboard.
  if (event.livemode === true && env.NODE_ENV !== "production") {
    console.warn("[stripe] livemode event rejected outside production:", event.id, event.type);
    return json({ error: "LIVEMODE_REJECTED" }, 400);
  }

  try {
    const outcome = await applyStripeEvent(event);
    if (outcome === "flagged") {
      console.warn("[stripe] payment needs admin review:", event.id, event.type);
    }
    return json({ received: true }, 200);
  } catch (error) {
    // 500 makes Stripe retry; the event row was rolled back with the failed transaction.
    console.error("[stripe] webhook failed:", event.id, event.type, error instanceof Error ? error.name : typeof error);
    return json({ error: "INTERNAL" }, 500);
  }
}

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DemoRefreshRefused, refreshDemo } from "@/lib/data/demo-refresh";
import { env } from "@/lib/env";

const authorizationSchema = z.string().max(1_024).startsWith("Bearer ");

function json(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compares digests: always 32 bytes, so neither the content nor the length of the secret leaks. */
function isScheduler(authorization: string | null): boolean {
  const header = authorizationSchema.safeParse(authorization);
  if (!env.CRON_SECRET || !header.success) return false;
  return timingSafeEqual(digest(header.data), digest(`Bearer ${env.CRON_SECRET}`));
}

/**
 * GET /api/cron/refresh-demo, called once a day by Vercel Cron (vercel.json). There is no session:
 * the scheduler is authenticated by CRON_SECRET (documented exception to "session, then role").
 * Without CRON_SECRET nobody can run it. Takes no input. Logs and responses hold codes and counts only.
 */
export async function GET(request: Request): Promise<Response> {
  if (!isScheduler(request.headers.get("authorization"))) return json({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const { DEMO_LOGIN_EMAIL: email, DEMO_LOGIN_PASSWORD: password } = env;
    const result = await refreshDemo(email && password ? { email, password } : undefined);
    console.log("[cron] demo refreshed:", JSON.stringify(result));
    return json({ ok: true, ...result }, 200);
  } catch (error) {
    if (error instanceof DemoRefreshRefused) {
      console.error("[cron] demo refresh refused, nothing written:", error.code);
      return json({ ok: false, error: error.code }, 409);
    }
    console.error("[cron] demo refresh failed:", error instanceof Error ? error.name : typeof error);
    return json({ ok: false, error: "INTERNAL" }, 500);
  }
}

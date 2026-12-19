import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { ROLE } from "@/db/schema";
import { AuthError, getCurrentUser, requireRole, type SessionUser } from "@/lib/auth";

export type MemberGateResult =
  | { status: "ok"; viewer: SessionUser }
  | { status: "staff"; user: SessionUser | null };

/**
 * Enforces requireRole(ROLE.MEMBER) for member layout and pages.
 * Keeps redirect() strictly outside try/catch so NEXT_REDIRECT is never swallowed.
 * Memoised per request (React cache), so the layout and the page share one session lookup
 * while each still calls it: a layout check alone does not protect a page.
 */
export const getMemberGate = cache(async function getMemberGate(): Promise<MemberGateResult> {
  let outcome: "ok" | "forbidden" | "unauthenticated" = "unauthenticated";
  let viewer: SessionUser | null = null;

  try {
    viewer = await requireRole(ROLE.MEMBER);
    outcome = "ok";
  } catch (error) {
    if (error instanceof AuthError && error.code === "FORBIDDEN") {
      outcome = "forbidden";
    } else if (error instanceof AuthError && error.code === "UNAUTHENTICATED") {
      outcome = "unauthenticated";
    } else {
      throw error;
    }
  }

  if (outcome === "unauthenticated") redirect("/login");
  if (outcome === "forbidden") return { status: "staff", user: await getCurrentUser() };
  return { status: "ok", viewer: viewer! };
});

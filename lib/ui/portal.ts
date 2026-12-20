import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import type { Role } from "@/db/schema";
import { AuthError, getCurrentUser, hasRole, requireRole, STAFF_ROLES, type SessionUser } from "@/lib/auth";

export type PortalPath = "/dashboard" | "/staff";

/** Where a signed-in user lands: their own portal. Role checks go through hasRole() only. */
export function homePathFor(user: SessionUser): PortalPath {
  return hasRole(user, ...STAFF_ROLES) ? "/staff" : "/dashboard";
}

/** The root page's target: the user's portal, or /login when signed out. */
export async function resolveHomePath(): Promise<PortalPath | "/login"> {
  const user = await getCurrentUser();
  return user ? homePathFor(user) : "/login";
}

export type PortalGateResult =
  | { status: "ok"; viewer: SessionUser }
  | { status: "wrong-role"; user: SessionUser | null };

async function portalGate(...roles: [Role, ...Role[]]): Promise<PortalGateResult> {
  let outcome: "ok" | "forbidden" | "unauthenticated" = "unauthenticated";
  let viewer: SessionUser | null = null;
  try {
    viewer = await requireRole(...roles);
    outcome = "ok";
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    outcome = error.code === "FORBIDDEN" ? "forbidden" : "unauthenticated";
  }
  // redirect() stays outside try/catch so NEXT_REDIRECT is never swallowed.
  if (outcome === "unauthenticated") redirect("/login");
  if (outcome === "forbidden") return { status: "wrong-role", user: await getCurrentUser() };
  return { status: "ok", viewer: viewer! };
}

/**
 * requireRole(...roles) for a portal layout and its pages. Memoised per request and role, so the
 * layout and the page share one session lookup while each still calls it (a layout check alone
 * does not protect a page).
 */
export const getPortalGate = cache(portalGate);

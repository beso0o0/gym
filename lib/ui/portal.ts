import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { ROLE, type Role } from "@/db/schema";
import { AuthError, getCurrentUser, hasRole, requireRole, type SessionUser } from "@/lib/auth";

export type PortalPath = "/dashboard" | "/trainer" | "/admin";

/** Where a signed-in user lands: their own portal. Role checks go through hasRole() only. */
export function homePathFor(user: SessionUser): PortalPath {
  if (hasRole(user, ROLE.ADMIN)) return "/admin";
  if (hasRole(user, ROLE.TRAINER)) return "/trainer";
  return "/dashboard";
}

/** The root page's target: the user's portal, or /login when signed out. */
export async function resolveHomePath(): Promise<PortalPath | "/login"> {
  const user = await getCurrentUser();
  return user ? homePathFor(user) : "/login";
}

export type PortalGateResult =
  | { status: "ok"; viewer: SessionUser }
  | { status: "wrong-role"; user: SessionUser | null };

async function portalGate(role: Role): Promise<PortalGateResult> {
  let outcome: "ok" | "forbidden" | "unauthenticated" = "unauthenticated";
  let viewer: SessionUser | null = null;
  try {
    viewer = await requireRole(role);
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
 * requireRole(role) for a portal layout and its pages. Memoised per request and role, so the
 * layout and the page share one session lookup while each still calls it (a layout check alone
 * does not protect a page).
 */
export const getPortalGate = cache(portalGate);

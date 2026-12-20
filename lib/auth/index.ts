import "server-only";
import type { Role } from "@/db/schema";
import { AuthError, hasRole, type SessionUser } from "./roles";
import { readSessionToken, validateSessionToken } from "./session";

export { AuthError, canManageFreeze, FREEZE_MANAGER_ROLES, hasRole, STAFF_ROLES, type SessionUser } from "./roles";

/** The signed-in user, or null. Reads and validates the session cookie on every call. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const token = await readSessionToken();
  return token ? validateSessionToken(token) : null;
}

/** Throws AuthError("UNAUTHENTICATED") when there is no valid session. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("UNAUTHENTICATED");
  return user;
}

/** Session check, then role check. Throws AuthError on failure. */
export async function requireRole(...roles: [Role, ...Role[]]): Promise<SessionUser> {
  const user = await requireUser();
  if (!hasRole(user, ...roles)) throw new AuthError("FORBIDDEN");
  return user;
}

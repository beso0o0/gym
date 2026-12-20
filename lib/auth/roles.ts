import { ROLE, type Role, type User } from "@/db/schema";

/** The user shape exposed to the app. Never includes the password hash. */
export type SessionUser = Pick<User, "id" | "email" | "name" | "role">;

export class AuthError extends Error {
  constructor(readonly code: "UNAUTHENTICATED" | "FORBIDDEN") {
    super(code);
    this.name = "AuthError";
  }
}

/** The single place role values are compared. */
export function hasRole(user: SessionUser, ...roles: readonly Role[]): boolean {
  return roles.includes(user.role);
}

/**
 * Who may freeze / unfreeze any membership. Owner decision: coaches handle freezes at the desk.
 * Renew, add plan and payments stay ADMIN-only.
 */
export const FREEZE_MANAGER_ROLES = [ROLE.TRAINER, ROLE.ADMIN] as const satisfies readonly [Role, ...Role[]];

export function canManageFreeze(user: SessionUser): boolean {
  return hasRole(user, ...FREEZE_MANAGER_ROLES);
}

/** Roles that use the staff portal (/staff). What each one sees there is decided on the server. */
export const STAFF_ROLES = [ROLE.TRAINER, ROLE.ADMIN] as const satisfies readonly [Role, ...Role[]];

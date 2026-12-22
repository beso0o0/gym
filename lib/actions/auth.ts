"use server";

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { users } from "@/db/schema";
import { fail, ok, parseInput, runAction, type ActionResult } from "@/lib/action-result";
import type { SessionUser } from "@/lib/auth";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "@/lib/data/errors";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  clearSessionCookie,
  createSession,
  deleteSessionByToken,
  readSessionToken,
  setSessionCookie,
} from "@/lib/auth/session";
import { clientIpFrom, ipRateBucket } from "@/lib/gate/client-ip";
import { gateTrustedProxyHops } from "@/lib/gate/config";
import {
  clearRateLimit,
  hitStrictRateLimit,
  LOGIN_FAILURE_LIMIT,
  LOGIN_IP_LIMIT,
  LOGIN_RATE_WINDOW_MS,
  loginFailureKey,
  loginIpKey,
  REGISTER_IP_LIMIT,
  REGISTER_RATE_WINDOW_MS,
  registerIpKey,
} from "@/lib/redis/rate-limit";
import { loginSchema, registerSchema } from "@/lib/validation";

// register and login are public by design (no session or role check).
// The role is never taken from input: new accounts are always MEMBER (column default).

/**
 * Who to count public attempts against. Without a trusted proxy the IP is unknown, and everyone
 * shares one bucket: stricter than intended, but never unlimited.
 */
async function rateLimitClient(): Promise<string> {
  const ip = clientIpFrom(await headers(), gateTrustedProxyHops);
  return ip ? ipRateBucket(ip) : "unknown";
}

async function startSession(userId: string): Promise<void> {
  const previous = await readSessionToken();
  if (previous) await deleteSessionByToken(previous); // rotate: never reuse a pre-login session
  const { token, expiresAt } = await createSession(userId);
  await setSessionCookie(token, expiresAt);
}

/** Public. Limited per IP (REGISTER_IP_LIMIT) before the password is hashed. */
export async function register(input: unknown): Promise<ActionResult<SessionUser>> {
  return runAction(async () => {
    const parsed = parseInput(registerSchema, input);
    if (!parsed.ok) return parsed.result;
    const { email, password, name } = parsed.data;

    const client = await rateLimitClient();
    if (!(await hitStrictRateLimit(registerIpKey(client), REGISTER_IP_LIMIT, REGISTER_RATE_WINDOW_MS))) {
      return fail("RATE_LIMITED");
    }

    let user: SessionUser;
    try {
      [user] = await db
        .insert(users)
        .values({ email, name, passwordHash: await hashPassword(password) })
        .returning({ id: users.id, email: users.email, name: users.name, role: users.role });
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return fail("EMAIL_TAKEN");
      throw error;
    }
    await startSession(user.id);
    return ok(user);
  });
}

/**
 * Public. Limited before the password is hashed: every attempt per IP, then failures per IP + email.
 * The failure is counted up front and forgotten on success, so parallel guesses cannot all slip
 * past the check. Unknown emails are counted the same way: RATE_LIMITED reveals nothing.
 */
export async function login(input: unknown): Promise<ActionResult<SessionUser>> {
  return runAction(async () => {
    const parsed = parseInput(loginSchema, input);
    if (!parsed.ok) return parsed.result;
    const { email, password } = parsed.data;

    const client = await rateLimitClient();
    const failureKey = loginFailureKey(client, email);
    if (
      !(await hitStrictRateLimit(loginIpKey(client), LOGIN_IP_LIMIT, LOGIN_RATE_WINDOW_MS)) ||
      !(await hitStrictRateLimit(failureKey, LOGIN_FAILURE_LIMIT, LOGIN_RATE_WINDOW_MS))
    ) {
      return fail("RATE_LIMITED");
    }

    const [row] = await db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    // Same error and comparable timing whether the email is unknown or the password is wrong.
    const valid = await verifyPassword(row?.passwordHash ?? null, password);
    if (!row || !valid) return fail("INVALID_CREDENTIALS");
    await clearRateLimit(failureKey);

    await startSession(row.id);
    return ok({ id: row.id, email: row.email, name: row.name, role: row.role });
  });
}

/** Deletes the current session row (if any) and clears the cookie. Safe to call when signed out. */
export async function logout(): Promise<ActionResult<null>> {
  return runAction(async () => {
    const token = await readSessionToken();
    if (token) await deleteSessionByToken(token);
    await clearSessionCookie();
    return ok(null);
  });
}

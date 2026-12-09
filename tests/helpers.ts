import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { gymClasses, memberships, users, type Role } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { CookieJar, withCookies } from "./support/next-headers";

export const PASSWORD = "correct-horse-battery";
let passwordHash: Promise<string> | undefined;

export async function makeUser(role: Role, name = role.toLowerCase()) {
  passwordHash ??= hashPassword(PASSWORD);
  const [user] = await db
    .insert(users)
    .values({ email: `${name}-${randomUUID()}@example.test`, name, role, passwordHash: await passwordHash })
    .returning();
  return user;
}

/** A cookie jar holding a fresh session for the user: "a browser signed in as user". */
export async function signedInAs(user: { id: string }): Promise<CookieJar> {
  const { token } = await createSession(user.id);
  const jar = new CookieJar();
  jar.set(SESSION_COOKIE, token);
  return jar;
}

/** Runs an action as a simulated request from the given browser (cookie jar). */
export function as<T>(jar: CookieJar, fn: () => Promise<T>): Promise<T> {
  return withCookies(jar, fn);
}

export const anonymous = () => new CookieJar();

export async function makeClass(trainerId: string, opts: { capacity?: number; startsAt?: Date } = {}) {
  const [cls] = await db
    .insert(gymClasses)
    .values({
      trainerId,
      title: "Spin",
      capacity: opts.capacity ?? 10,
      startsAt: opts.startsAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .returning();
  return cls;
}

export async function makeMembership(userId: string) {
  const startsAt = new Date();
  const [m] = await db
    .insert(memberships)
    .values({ userId, plan: "monthly", startsAt, endsAt: new Date(startsAt.getTime() + 30 * 86_400_000) })
    .returning();
  return m;
}

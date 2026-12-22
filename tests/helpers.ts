import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { gymClasses, memberships, users, type Membership, type Role } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { gateSecrets } from "@/lib/gate/config";
import { signGateToken } from "@/lib/gate/token";
import { POST as gateCheckInPOST } from "@/app/api/gate/check-in/route";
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

/** A signed-out browser, optionally at a given client IP. */
export function anonymous(ip?: string): CookieJar {
  const jar = new CookieJar();
  jar.ip = ip;
  return jar;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export async function makeClass(
  trainerId: string,
  opts: { capacity?: number; startsAt?: Date; status?: "scheduled" | "cancelled" } = {},
) {
  const startsAt = opts.startsAt ?? new Date(Date.now() + DAY);
  const [cls] = await db
    .insert(gymClasses)
    .values({
      trainerId,
      title: "Spin",
      capacity: opts.capacity ?? 10,
      startsAt,
      endsAt: new Date(startsAt.getTime() + HOUR),
      status: opts.status ?? "scheduled",
    })
    .returning();
  return cls;
}

/** Defaults: active, started an hour ago, 30 days long (covers classes in the next few weeks). */
export async function makeMembership(
  userId: string,
  opts: { status?: Membership["status"]; startsAt?: Date; endsAt?: Date; frozenAt?: Date } = {},
) {
  const startsAt = opts.startsAt ?? new Date(Date.now() - HOUR);
  const status = opts.status ?? "active";
  const [m] = await db
    .insert(memberships)
    .values({
      userId,
      plan: "monthly",
      status,
      startsAt,
      endsAt: opts.endsAt ?? new Date(startsAt.getTime() + 30 * DAY),
      frozenAt: opts.frozenAt ?? (status === "frozen" ? new Date() : null),
    })
    .returning();
  return m;
}

/** A fresh check-in token for the member, signed with the app's current secret. */
export function gateTokenFor(userId: string, now?: Date): string {
  return signGateToken(userId, gateSecrets.current, now).token;
}

/** POST /api/gate/check-in as the given browser. Returns status and parsed JSON body. */
export async function scan(
  jar: CookieJar,
  body: unknown,
  opts: { headers?: Record<string, string>; rawBody?: string } = {},
): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  const request = new Request("http://localhost/api/gate/check-in", {
    method: "POST",
    headers: { "content-type": "application/json", ...opts.headers },
    body: opts.rawBody ?? JSON.stringify(body),
  });
  const res = await as(jar, () => gateCheckInPOST(request));
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), text };
}

/** A MEMBER with an active membership, signed in. */
export async function memberWithPlan(name = "member") {
  const user = await makeUser("MEMBER", name);
  await makeMembership(user.id);
  return { user, jar: await signedInAs(user) };
}

/** A MEMBER whose active plan ends in `daysLeft` days (default 2: inside the renewal window), signed in. */
export async function memberInRenewalWindow(name = "member", daysLeft = 2) {
  const user = await makeUser("MEMBER", name);
  const plan = await makeMembership(user.id, { endsAt: new Date(Date.now() + daysLeft * DAY) });
  return { user, plan, jar: await signedInAs(user) };
}

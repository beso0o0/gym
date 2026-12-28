import { and, eq, inArray, ne } from "drizzle-orm";
import type { Tx } from "@/db";
import { memberships, ROLE, users } from "@/db/schema";
import { lockMembershipsOf } from "@/lib/data/memberships";
import { SEED_USER_IDS } from "./seed-ids";

function sample(key: string, name: string, status: "active" | "frozen" | "expired" | "none") {
  return {
    id: `10000000-0000-4000-8000-0000000000${key}`,
    planId: `20000000-0000-4000-8000-0000000000${key}`,
    email: `sample${key}@gym.local`,
    name,
    status,
  };
}

export const SAMPLE_MEMBERS = [
  sample("11", "Salma Ali", "active"),
  sample("12", "Omar Emad", "active"),
  sample("13", "Farah Samir", "active"),
  sample("14", "Hany Adel", "frozen"),
  sample("15", "Dina Khaled", "expired"),
  sample("16", "Youssef Amin", "none"),
];

const DAY = 86_400_000;

export async function resetSampleMembers(tx: Tx, now: Date) {
  for (const { id, name, email, planId, status } of SAMPLE_MEMBERS) {
    // An invalid Argon2 encoding always fails verifyPassword. Never adopt a signup by email.
    await tx.insert(users).values({ id, name, email, role: ROLE.MEMBER, passwordHash: "!" }).onConflictDoNothing();
    const [member] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, id), eq(users.email, email), eq(users.role, ROLE.MEMBER), eq(users.passwordHash, "!")))
      .for("no key update");
    if (!member) continue;

    await lockMembershipsOf(tx, id);
    await tx.update(memberships).set({ status: "expired", frozenAt: null, frozenBy: null })
      .where(and(eq(memberships.userId, id), ne(memberships.id, planId), inArray(memberships.status, ["active", "frozen"])));
    if (status === "none") continue;

    const plan = {
      plan: "monthly",
      status,
      startsAt: new Date(now.getTime() - (status === "expired" ? 31 : 5) * DAY),
      endsAt: new Date(now.getTime() + (status === "expired" ? -1 : 25) * DAY),
      frozenAt: status === "frozen" ? now : null,
      frozenBy: status === "frozen" ? SEED_USER_IDS.owner : null,
    };
    await tx.insert(memberships).values({ id: planId, userId: id, ...plan })
      .onConflictDoUpdate({ target: memberships.id, set: plan, setWhere: eq(memberships.userId, id) });
  }
}

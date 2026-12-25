import "../lib/load-dotenv"; // must stay first: populates process.env before lib/env parses it
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";
import * as schema from "../db/schema";
import { hashPassword } from "../lib/auth/password";
import { env } from "../lib/env";
import { cairoWallTime } from "../lib/ui/dates";
import { assertSeedTarget, DEV_SEED_PASSWORD } from "./seed-guard";

/**
 * Seed-only variables, set in the shell session for one run, never in .env and never on Vercel.
 * Empty means unset. Parsed here (not in lib/env) because the app itself never uses them.
 */
const seedEnvSchema = z.object({
  SEED_REMOTE_HOST: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).max(255).optional()),
  SEED_PASSWORD: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(256).optional()),
  SEED_OWNER_PASSWORD: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(256).optional()),
  TEST_DATABASE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
});

/**
 * Seed. Safe to run any number of times: it brings the demo data back to a known state.
 * Local by default. A hosted demo database only with the explicit opt-in (see scripts/seed-guard.ts):
 * SEED_REMOTE_HOST = the exact DATABASE_URL host, plus SEED_PASSWORD (members)
 * and SEED_OWNER_PASSWORD (the owner).
 *   - Users: created once. A local seed never overwrites them, except the owner's (Mona) role, which
 *     is always set to ADMIN (gym owner who also coaches, one staff portal at /staff). A remote seed
 *     also sets all three passwords again, and signs the owner out everywhere.
 *   - Nour's membership, the 8 classes and the 4 bookings: reset on every run, so the schedule is
 *     always in the future and cancelled/extra bookings from click-through testing are cleared.
 *   - It only ever touches rows with the fixed seed ids below (and bookings of the seeded members
 *     on the seeded classes). Anything else in the database is left alone.
 * Refuses NODE_ENV=production, the test database, and any non-local host without the opt-in.
 * Documented local-only password for every seeded account: DEV_SEED_PASSWORD (scripts/seed-guard.ts).
 * A remote seed uses SEED_PASSWORD and SEED_OWNER_PASSWORD instead and never prints them.
 */

// ...0001 was the old admin@gym.local demo account; it is no longer seeded (an existing row is left alone).
const SEED_IDS = {
  owner: "10000000-0000-4000-8000-000000000002", // Mona: owner (ADMIN) and coach
  memberNour: "10000000-0000-4000-8000-000000000003",
  memberKarim: "10000000-0000-4000-8000-000000000004",
  membershipNour: "20000000-0000-4000-8000-000000000001",
  classes: [
    "30000000-0000-4000-8000-000000000001",
    "30000000-0000-4000-8000-000000000002",
    "30000000-0000-4000-8000-000000000003",
    "30000000-0000-4000-8000-000000000004",
    "30000000-0000-4000-8000-000000000005",
    "30000000-0000-4000-8000-000000000006",
    "30000000-0000-4000-8000-000000000007",
    "30000000-0000-4000-8000-000000000008",
  ],
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

async function seed() {
  const seedEnv = seedEnvSchema.safeParse(process.env);
  if (!seedEnv.success) {
    // Names only, never values.
    throw new Error(`Invalid seed variables: ${seedEnv.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  }
  const target = assertSeedTarget({
    nodeEnv: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
    testDatabaseUrl: seedEnv.data.TEST_DATABASE_URL, // only compared against, never connected to
    remoteHost: seedEnv.data.SEED_REMOTE_HOST,
    password: seedEnv.data.SEED_PASSWORD,
    ownerPassword: seedEnv.data.SEED_OWNER_PASSWORD,
  });
  const password = target.mode === "remote" ? target.password : DEV_SEED_PASSWORD;
  if (target.mode === "remote") console.log(`Seeding the hosted demo database on "${target.host}" (explicit opt-in).`);

  // prepare false: also safe if a pooled (PgBouncer) URL is used by mistake instead of the direct one.
  const client = postgres(env.DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });
  const db = drizzle({ client, schema });

  try {
    const passwordHash = await hashPassword(password);
    const ownerPasswordHash = target.mode === "remote" ? await hashPassword(target.ownerPassword) : passwordHash;
    const now = Date.now();

    const classDefs = [
      // Starts in 75 minutes: inside the 2h cutoff, so Cancel is closed for Nour's booking.
      { startsAt: new Date(now + 75 * MIN_MS), title: "HIIT Express", durationMin: 45, capacity: 12 },
      { startsAt: cairoWallTime(1, 9, 0), title: "Spin 45", durationMin: 45, capacity: 2 }, // 1 seat left
      { startsAt: cairoWallTime(1, 18, 0), title: "Kettlebell Power", durationMin: 60, capacity: 12 },
      { startsAt: cairoWallTime(2, 8, 0), title: "Strength Foundations", durationMin: 60, capacity: 10 },
      { startsAt: cairoWallTime(2, 19, 0), title: "Boxing Basics", durationMin: 50, capacity: 1 }, // full
      { startsAt: cairoWallTime(3, 10, 0), title: "Mobility Flow", durationMin: 45, capacity: 16 },
      { startsAt: cairoWallTime(4, 17, 30), title: "Core Conditioning", durationMin: 45, capacity: 14 },
      { startsAt: cairoWallTime(5, 11, 0), title: "Sunday Sweat", durationMin: 60, capacity: 20 },
    ].map((c, i) => ({
      id: SEED_IDS.classes[i],
      trainerId: SEED_IDS.owner,
      title: c.title,
      startsAt: c.startsAt,
      endsAt: new Date(c.startsAt.getTime() + c.durationMin * MIN_MS),
      capacity: c.capacity,
      status: "scheduled" as const,
    }));

    await db.transaction(async (tx) => {
      // Owner: the upsert promotes existing dev DBs. A local seed keeps the existing password; a remote
      // seed replaces it, so an existing owner stops sharing the members' password.
      await tx
        .insert(schema.users)
        .values({
          id: SEED_IDS.owner,
          email: "coach.mona@gym.local",
          name: "Mona Hassan",
          role: schema.ROLE.ADMIN,
          passwordHash: ownerPasswordHash,
        })
        .onConflictDoUpdate({
          target: schema.users.id,
          set: { role: schema.ROLE.ADMIN, ...(target.mode === "remote" && { passwordHash: ownerPasswordHash }) },
        });
      if (target.mode === "remote") {
        await tx.delete(schema.sessions).where(eq(schema.sessions.userId, SEED_IDS.owner));
      }
      await tx
        .insert(schema.users)
        .values([
          { id: SEED_IDS.memberNour, email: "nour@gym.local", name: "Nour Adel", role: schema.ROLE.MEMBER, passwordHash },
          { id: SEED_IDS.memberKarim, email: "karim@gym.local", name: "Karim Tarek", role: schema.ROLE.MEMBER, passwordHash },
        ])
        .onConflictDoNothing();
      // A remote seed is also how a hosted demo password is changed: there is no password screen.
      if (target.mode === "remote") {
        await tx
          .update(schema.users)
          .set({ passwordHash })
          .where(inArray(schema.users.id, [SEED_IDS.memberNour, SEED_IDS.memberKarim]));
      }

      // Nour always has an active plan covering the next month; Karim intentionally has none.
      const membership = {
        userId: SEED_IDS.memberNour,
        plan: "monthly",
        status: "active" as const,
        startsAt: new Date(now - DAY_MS),
        endsAt: new Date(now + 30 * DAY_MS),
      };
      await tx
        .insert(schema.memberships)
        .values({ id: SEED_IDS.membershipNour, ...membership })
        .onConflictDoUpdate({ target: schema.memberships.id, set: membership });

      for (const cls of classDefs) {
        await tx
          .insert(schema.gymClasses)
          .values(cls)
          .onConflictDoUpdate({
            target: schema.gymClasses.id,
            set: {
              trainerId: cls.trainerId,
              title: cls.title,
              startsAt: cls.startsAt,
              endsAt: cls.endsAt,
              capacity: cls.capacity,
              status: cls.status,
            },
          });
      }

      // Reset the demo bookings: clear the seeded members' bookings on the seeded classes, then re-add.
      await tx
        .delete(schema.bookings)
        .where(
          and(
            inArray(schema.bookings.userId, [SEED_IDS.memberNour, SEED_IDS.memberKarim]),
            inArray(schema.bookings.classId, [...SEED_IDS.classes]),
          ),
        );
      await tx.insert(schema.bookings).values([
        // Nour: one inside the cutoff (cancel closed) and one comfortably outside it,
        // 1 of 2 seats in Spin 45, and the only seat in Boxing Basics (full).
        // Karim has no plan (the onboarding demo), so he has no bookings either.
        { userId: SEED_IDS.memberNour, classId: SEED_IDS.classes[0] },
        { userId: SEED_IDS.memberNour, classId: SEED_IDS.classes[3] },
        { userId: SEED_IDS.memberNour, classId: SEED_IDS.classes[1] },
        { userId: SEED_IDS.memberNour, classId: SEED_IDS.classes[4] },
      ]);
    });

    console.log("Seeded dev data (reset to a known state): 3 users, Nour's plan, 8 classes, 4 bookings.");
    console.log("Accounts: nour@gym.local (active plan), karim@gym.local (no plan), coach.mona@gym.local (owner: ADMIN + coach)");
    if (target.mode === "local") console.log(`Local dev password for all of them: ${DEV_SEED_PASSWORD}`);
    else {
      console.log("Passwords: SEED_PASSWORD (members) and SEED_OWNER_PASSWORD (owner), not printed.");
      console.log("All three accounts now use these passwords.");
    }
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  // Messages are safe to print: the guard and Postgres errors never include the connection string.
  console.error("db:seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});

import "../lib/load-dotenv"; // must stay first: populates process.env before lib/env parses it
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../db/schema";
import { hashPassword } from "../lib/auth/password";
import { env } from "../lib/env";

/**
 * Dev-only seed script. Documented dev password for all seeded local accounts:
 *   GymDevPass123!
 * Refuses to run in production or against any non-local DATABASE_URL host.
 */
export const DEV_SEED_PASSWORD = "GymDevPass123!";

const SEED_IDS = {
  admin: "10000000-0000-4000-8000-000000000001",
  trainer: "10000000-0000-4000-8000-000000000002",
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

function cairoLocalTime(daysFromToday: number, hour: number, minute: number): Date {
  const cairoToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + daysFromToday * DAY_MS));

  // Africa/Cairo is UTC+2 in winter / UTC+3 in summer; adjust from UTC guess using the formatted Cairo hour.
  const guess = new Date(`${cairoToday}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
  const cairoHour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Cairo",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(guess),
  );
  let diffHours = cairoHour - hour;
  if (diffHours < -12) diffHours += 24;
  if (diffHours > 12) diffHours -= 24;
  return new Date(guess.getTime() - diffHours * 60 * MIN_MS);
}

function assertLocalSeedEnvironment() {
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to run db:seed when NODE_ENV=production.");
  }
  const { hostname } = new URL(env.DATABASE_URL);
  if (hostname !== "127.0.0.1" && hostname !== "localhost") {
    throw new Error(`Refusing to run db:seed against non-local host "${hostname}".`);
  }
}

async function seed() {
  assertLocalSeedEnvironment();

  const client = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} });
  const db = drizzle({ client, schema });

  try {
    const passwordHash = await hashPassword(DEV_SEED_PASSWORD);

    await db
      .insert(schema.users)
      .values([
        {
          id: SEED_IDS.admin,
          email: "admin@gym.local",
          name: "Admin User",
          role: schema.ROLE.ADMIN,
          passwordHash,
        },
        {
          id: SEED_IDS.trainer,
          email: "coach.mona@gym.local",
          name: "Mona Hassan",
          role: schema.ROLE.TRAINER,
          passwordHash,
        },
        {
          id: SEED_IDS.memberNour,
          email: "nour@gym.local",
          name: "Nour Adel",
          role: schema.ROLE.MEMBER,
          passwordHash,
        },
        {
          id: SEED_IDS.memberKarim,
          email: "karim@gym.local",
          name: "Karim Tarek",
          role: schema.ROLE.MEMBER,
          passwordHash,
        },
      ])
      .onConflictDoNothing();

    // Ensure Nour has an active membership (Karim intentionally has none).
    const [existingActive] = await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, SEED_IDS.memberNour), eq(schema.memberships.status, "active")))
      .limit(1);

    if (!existingActive) {
      const startsAt = new Date(Date.now() - DAY_MS);
      const endsAt = new Date(Date.now() + 30 * DAY_MS);
      await db
        .insert(schema.memberships)
        .values({
          id: SEED_IDS.membershipNour,
          userId: SEED_IDS.memberNour,
          plan: "monthly",
          status: "active",
          startsAt,
          endsAt,
        })
        .onConflictDoNothing();
    }

    const now = Date.now();
    const classDefs = [
      {
        id: SEED_IDS.classes[0],
        title: "HIIT Express",
        startsAt: new Date(now + 75 * MIN_MS), // inside 2h cutoff -> tests CANCELLATION_CLOSED
        durationMin: 45,
        capacity: 12,
      },
      {
        id: SEED_IDS.classes[1],
        title: "Spin 45",
        startsAt: cairoLocalTime(1, 9, 0),
        durationMin: 45,
        capacity: 2, // 1 booked -> 1 seat left
      },
      {
        id: SEED_IDS.classes[2],
        title: "Kettlebell Power",
        startsAt: cairoLocalTime(1, 18, 0),
        durationMin: 60,
        capacity: 12,
      },
      {
        id: SEED_IDS.classes[3],
        title: "Strength Foundations",
        startsAt: cairoLocalTime(2, 8, 0),
        durationMin: 60,
        capacity: 10,
      },
      {
        id: SEED_IDS.classes[4],
        title: "Boxing Basics",
        startsAt: cairoLocalTime(2, 19, 0),
        durationMin: 50,
        capacity: 1, // 1 booked -> full
      },
      {
        id: SEED_IDS.classes[5],
        title: "Mobility Flow",
        startsAt: cairoLocalTime(3, 10, 0),
        durationMin: 45,
        capacity: 16,
      },
      {
        id: SEED_IDS.classes[6],
        title: "Core Conditioning",
        startsAt: cairoLocalTime(4, 17, 30),
        durationMin: 45,
        capacity: 14,
      },
      {
        id: SEED_IDS.classes[7],
        title: "Sunday Sweat",
        startsAt: cairoLocalTime(5, 11, 0),
        durationMin: 60,
        capacity: 20,
      },
    ];

    await db
      .insert(schema.gymClasses)
      .values(
        classDefs.map((c) => ({
          id: c.id,
          trainerId: SEED_IDS.trainer,
          title: c.title,
          startsAt: c.startsAt,
          endsAt: new Date(c.startsAt.getTime() + c.durationMin * MIN_MS),
          capacity: c.capacity,
          status: "scheduled" as const,
        })),
      )
      .onConflictDoNothing();

    await db
      .insert(schema.bookings)
      .values([
        // Nour has a booking inside 2h cutoff (tests NEXT CLASS + CANCELLATION_CLOSED) and one >2h away.
        { userId: SEED_IDS.memberNour, classId: SEED_IDS.classes[0], status: "booked" },
        { userId: SEED_IDS.memberNour, classId: SEED_IDS.classes[3], status: "booked" },
        // Karim holds 1 seat in Spin 45 (leaving 1 seat open) and the sole seat in Boxing Basics (full).
        { userId: SEED_IDS.memberKarim, classId: SEED_IDS.classes[1], status: "booked" },
        { userId: SEED_IDS.memberKarim, classId: SEED_IDS.classes[4], status: "booked" },
      ])
      .onConflictDoNothing({ target: [schema.bookings.userId, schema.bookings.classId] });

    console.log("Seeded dev users (admin, trainer, 2 members), 1 active membership, 8 upcoming classes, and 4 bookings.");
    console.log(`Dev login password for all seeded accounts: ${DEV_SEED_PASSWORD}`);
    console.log("Accounts: nour@gym.local (active plan), karim@gym.local (no plan), coach.mona@gym.local, admin@gym.local");
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  const cause = err && typeof err === "object" && "cause" in err ? (err as { cause?: unknown }).cause : undefined;
  console.error("db:seed failed:", err instanceof Error ? err.message : err);
  if (cause instanceof Error) {
    console.error("cause:", cause.name, cause.message);
  }
  process.exit(1);
});

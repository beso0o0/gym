import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const roleEnum = pgEnum("role", ["ADMIN", "TRAINER", "MEMBER"]);
export const membershipStatusEnum = pgEnum("membership_status", ["active", "expired", "cancelled", "frozen"]);
export const bookingStatusEnum = pgEnum("booking_status", ["booked", "cancelled"]);
export const classStatusEnum = pgEnum("class_status", ["scheduled", "cancelled"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(), // stored lowercased (normalised by Zod at the boundary)
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: roleEnum("role").notNull().default("MEMBER"),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The UNIQUE constraint creates the B-tree index used for lookups by token hash.
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    plan: text("plan").notNull(),
    status: membershipStatusEnum("status").notNull().default("active"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /**
     * Set while status = 'frozen', null otherwise; unfreezing extends ends_at by the frozen time.
     * Kept in step by the UPDATE WHERE clauses in lib/data/memberships.ts, not a CHECK: drizzle's
     * migrator applies pending migrations in one transaction, and Postgres refuses to use an enum
     * value in the transaction that added it.
     */
    frozenAt: timestamp("frozen_at", { withTimezone: true }),
  },
  (t) => [
    index("memberships_user_id_status_idx").on(t.userId, t.status),
    check("memberships_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const gymClasses = pgTable(
  "gym_classes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainerId: uuid("trainer_id")
      .notNull()
      .references(() => users.id),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    capacity: integer("capacity").notNull(),
    status: classStatusEnum("status").notNull().default("scheduled"),
  },
  (t) => [
    index("gym_classes_starts_at_idx").on(t.startsAt),
    index("gym_classes_trainer_id_idx").on(t.trainerId),
    check("gym_classes_capacity_positive", sql`${t.capacity} > 0`),
    check("gym_classes_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    classId: uuid("class_id")
      .notNull()
      .references(() => gymClasses.id, { onDelete: "cascade" }),
    status: bookingStatusEnum("status").notNull().default("booked"),
    createdAt: createdAt(),
  },
  (t) => [
    // Leading column user_id makes this unique index serve lookups by user_id too.
    unique("bookings_user_id_class_id_unique").on(t.userId, t.classId),
    index("bookings_class_id_idx").on(t.classId),
  ],
);

/**
 * One row per (user, client-generated key). Claimed and completed in the same transaction as the
 * action it guards, so a retried request replays the stored response instead of acting twice.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: uuid("key").notNull(),
    action: text("action").notNull(),
    requestHash: text("request_hash").notNull(),
    response: jsonb("response"),
    createdAt: createdAt(),
  },
  (t) => [
    // Leading column user_id also serves FK lookups by user.
    unique("idempotency_keys_user_id_key_unique").on(t.userId, t.key),
    // Range scans for expiring old keys.
    index("idempotency_keys_created_at_idx").on(t.createdAt),
  ],
);

/** One row per accepted gate scan. token_nonce UNIQUE makes every QR token single-use. */
export const checkIns = pgTable(
  "check_ins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scannedBy: uuid("scanned_by")
      .notNull()
      .references(() => users.id),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }).notNull().defaultNow(),
    tokenNonce: text("token_nonce").notNull().unique(),
  },
  (t) => [
    // Cooldown lookup (latest check-in per member); leading user_id also serves the FK.
    index("check_ins_user_id_checked_in_at_idx").on(t.userId, t.checkedInAt),
    index("check_ins_scanned_by_idx").on(t.scannedBy),
  ],
);

export const ROLES = roleEnum.enumValues;
export type Role = (typeof ROLES)[number];
/** Use these constants instead of role string literals. */
export const ROLE = Object.fromEntries(ROLES.map((r) => [r, r])) as { readonly [K in Role]: K };
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type GymClass = typeof gymClasses.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type CheckIn = typeof checkIns.$inferSelect;

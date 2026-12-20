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
  uniqueIndex,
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
    /** Staff user who froze the plan; set with frozen_at, cleared on unfreeze (history: membership_events). */
    frozenBy: uuid("frozen_by").references(() => users.id),
  },
  (t) => [
    index("memberships_user_id_status_idx").on(t.userId, t.status),
    index("memberships_frozen_by_idx").on(t.frozenBy),
    // At most one current (active or frozen) plan per user. Lapsed plans keep status 'active' until a
    // new plan starts: startMembershipInTx marks them 'expired' first (lib/data/memberships.ts).
    uniqueIndex("memberships_one_current_per_user").on(t.userId).where(sql`${t.status} in ('active', 'frozen')`),
    check("memberships_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const membershipEventActionEnum = pgEnum("membership_event_action", ["freeze", "unfreeze"]);

/** Audit trail: one row per freeze/unfreeze, written in the same transaction as the status change. */
export const membershipEvents = pgTable(
  "membership_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    action: membershipEventActionEnum("action").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // History of one membership, newest last; leading membership_id also serves the FK.
    index("membership_events_membership_id_created_at_idx").on(t.membershipId, t.createdAt),
    index("membership_events_actor_id_idx").on(t.actorId),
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

export const paymentStatusEnum = pgEnum("payment_status", ["pending", "paid", "failed", "expired"]);
/** renewal: extends payments.membership_id. purchase: starts a new plan (membership_id set once created). */
export const paymentKindEnum = pgEnum("payment_kind", ["renewal", "purchase"]);

/** Why a paid renewal was not applied to the membership. Set together with status 'paid', applied_at null. */
export const PAYMENT_REVIEW_REASONS = [
  "membership_frozen",
  "membership_cancelled",
  "membership_missing",
  "amount_mismatch",
  /** Another payment (or staff) already moved ends_at out of the renewal window. */
  "already_renewed",
  /** The member already had a current (active or frozen) plan when the payment landed. */
  "already_has_membership",
] as const;
export type PaymentReviewReason = (typeof PAYMENT_REVIEW_REASONS)[number];

/**
 * One row per Stripe Checkout Session for a membership renewal or a new-plan purchase. Written only
 * by the server: user, membership, amount and period never come from client input. Only the Stripe
 * webhook moves a row to paid and extends or creates the membership (exactly once: applied_at is set
 * in the same transaction, under FOR UPDATE).
 */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: paymentKindEnum("kind").notNull().default("renewal"),
    /** Required for a renewal; null for a purchase until the webhook creates the plan. */
    membershipId: uuid("membership_id").references(() => memberships.id),
    /** Client-generated per renewal attempt; a retry with the same key replays the same checkout. */
    idempotencyKey: uuid("idempotency_key").notNull(),
    stripeCheckoutSessionId: text("stripe_checkout_session_id").notNull().unique(),
    stripePaymentIntentId: text("stripe_payment_intent_id").unique(),
    /** Smallest currency unit, as reported by Stripe for the session. */
    amount: integer("amount").notNull(),
    currency: text("currency").notNull(),
    periodDays: integer("period_days").notNull(),
    status: paymentStatusEnum("status").notNull().default("pending"),
    /** Stored so a retried request returns the same Checkout page without calling Stripe again. */
    checkoutUrl: text("checkout_url").notNull(),
    /** When Stripe expires the Checkout Session. A pending row past this no longer blocks a new checkout. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    reviewReason: text("review_reason", { enum: PAYMENT_REVIEW_REASONS }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    // Leading column user_id also serves FK lookups by user.
    unique("payments_user_id_idempotency_key_unique").on(t.userId, t.idempotencyKey),
    index("payments_membership_id_idx").on(t.membershipId),
    // At most one open checkout per membership (backstop for the per-user advisory lock).
    uniqueIndex("payments_one_pending_per_membership").on(t.membershipId).where(sql`${t.status} = 'pending'`),
    // Purchases have no membership yet: at most one open purchase checkout per user.
    uniqueIndex("payments_one_pending_purchase_per_user")
      .on(t.userId)
      .where(sql`${t.status} = 'pending' and ${t.kind} = 'purchase'`),
    check("payments_renewal_has_membership", sql`${t.kind} = 'purchase' or ${t.membershipId} is not null`),
    check("payments_amount_positive", sql`${t.amount} > 0`),
    check("payments_period_days_positive", sql`${t.periodDays} > 0`),
    check(
      "payments_review_reason_valid",
      sql`${t.reviewReason} is null or ${t.reviewReason} in (${sql.raw(PAYMENT_REVIEW_REASONS.map((r) => `'${r}'`).join(", "))})`,
    ),
  ],
);

/** Stripe event ids already processed. The primary key makes a redelivered event a no-op. */
export const stripeEvents = pgTable("stripe_events", {
  eventId: text("event_id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ROLES = roleEnum.enumValues;
export type Role = (typeof ROLES)[number];
/** Use these constants instead of role string literals. */
export const ROLE = Object.fromEntries(ROLES.map((r) => [r, r])) as { readonly [K in Role]: K };
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type MembershipEvent = typeof membershipEvents.$inferSelect;
export type GymClass = typeof gymClasses.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type CheckIn = typeof checkIns.$inferSelect;
export type Payment = typeof payments.$inferSelect;

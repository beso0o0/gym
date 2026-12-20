ALTER TABLE "payments" DROP CONSTRAINT "payments_review_reason_valid";--> statement-breakpoint
-- expires_at: add nullable, backfill with Stripe's default Checkout lifetime (24h), then NOT NULL.
ALTER TABLE "payments" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
UPDATE "payments" SET "expires_at" = "created_at" + interval '24 hours' WHERE "expires_at" IS NULL;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "expires_at" SET NOT NULL;--> statement-breakpoint
-- Keep only the newest pending checkout per membership; older ones are closed as expired.
-- A late Stripe payment on a closed row is still recorded by the webhook (expired -> paid).
UPDATE "payments" SET "status" = 'expired'
WHERE "status" = 'pending'
  AND "id" NOT IN (
    SELECT DISTINCT ON ("membership_id") "id" FROM "payments"
    WHERE "status" = 'pending'
    ORDER BY "membership_id", "created_at" DESC, "id" DESC
  );--> statement-breakpoint
CREATE UNIQUE INDEX "payments_one_pending_per_membership" ON "payments" USING btree ("membership_id") WHERE "payments"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_review_reason_valid" CHECK ("payments"."review_reason" is null or "payments"."review_reason" in ('membership_frozen', 'membership_cancelled', 'membership_missing', 'amount_mismatch', 'already_renewed'));

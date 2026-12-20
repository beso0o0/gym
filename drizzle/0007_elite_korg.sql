CREATE TYPE "public"."payment_kind" AS ENUM('renewal', 'purchase');--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_review_reason_valid";--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "membership_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "kind" "payment_kind" DEFAULT 'renewal' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_one_current_per_user" ON "memberships" USING btree ("user_id") WHERE "memberships"."status" in ('active', 'frozen');--> statement-breakpoint
CREATE UNIQUE INDEX "payments_one_pending_purchase_per_user" ON "payments" USING btree ("user_id") WHERE "payments"."status" = 'pending' and "payments"."kind" = 'purchase';--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_renewal_has_membership" CHECK ("payments"."kind" = 'purchase' or "payments"."membership_id" is not null);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_review_reason_valid" CHECK ("payments"."review_reason" is null or "payments"."review_reason" in ('membership_frozen', 'membership_cancelled', 'membership_missing', 'amount_mismatch', 'already_renewed', 'already_has_membership'));
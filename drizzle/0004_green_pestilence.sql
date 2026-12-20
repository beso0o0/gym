ALTER TYPE "public"."membership_status" ADD VALUE 'frozen';--> statement-breakpoint
CREATE TABLE "check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"scanned_by" uuid NOT NULL,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"token_nonce" text NOT NULL,
	CONSTRAINT "check_ins_token_nonce_unique" UNIQUE("token_nonce")
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "frozen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_scanned_by_users_id_fk" FOREIGN KEY ("scanned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_ins_user_id_checked_in_at_idx" ON "check_ins" USING btree ("user_id","checked_in_at");--> statement-breakpoint
CREATE INDEX "check_ins_scanned_by_idx" ON "check_ins" USING btree ("scanned_by");
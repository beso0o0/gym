CREATE TYPE "public"."membership_event_action" AS ENUM('freeze', 'unfreeze');--> statement-breakpoint
CREATE TABLE "membership_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"membership_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" "membership_event_action" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "frozen_by" uuid;--> statement-breakpoint
ALTER TABLE "membership_events" ADD CONSTRAINT "membership_events_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_events" ADD CONSTRAINT "membership_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "membership_events_membership_id_created_at_idx" ON "membership_events" USING btree ("membership_id","created_at");--> statement-breakpoint
CREATE INDEX "membership_events_actor_id_idx" ON "membership_events" USING btree ("actor_id");--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_frozen_by_users_id_fk" FOREIGN KEY ("frozen_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memberships_frozen_by_idx" ON "memberships" USING btree ("frozen_by");
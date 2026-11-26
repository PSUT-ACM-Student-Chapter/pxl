CREATE TABLE "reminder_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"scope_id" text NOT NULL,
	"created_by" uuid,
	"enabled" boolean DEFAULT true NOT NULL,
	"cooldown_hours" integer DEFAULT 48 NOT NULL,
	"threshold" integer DEFAULT 3 NOT NULL,
	"custom_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reminder_rules" ADD CONSTRAINT "reminder_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reminder_rules_kind_scope_idx" ON "reminder_rules" USING btree ("kind","scope_id");--> statement-breakpoint
CREATE INDEX "reminder_rules_enabled_idx" ON "reminder_rules" USING btree ("enabled");--> statement-breakpoint
CREATE INDEX "notifications_actor_cat_created_idx" ON "notifications" USING btree ("actor_id","category","created_at");
CREATE TABLE "test_reactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"test_group_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"action" text NOT NULL,
	"summary" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "test_group_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "test_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "test_group_id" uuid;--> statement-breakpoint
ALTER TABLE "test_reactions" ADD CONSTRAINT "test_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "test_reactions_group_idx" ON "test_reactions" USING btree ("test_group_id","at");--> statement-breakpoint
CREATE INDEX "users_test_expires_idx" ON "users" USING btree ("test_expires_at");
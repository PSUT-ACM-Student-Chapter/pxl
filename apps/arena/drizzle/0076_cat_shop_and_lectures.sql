ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cat_wardrobe" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN IF NOT EXISTS "lecture_cat" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cat_feedings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"cat_id" text NOT NULL,
	"treat_id" text NOT NULL,
	"price" integer NOT NULL,
	"fed_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cat_feedings_user_idx" ON "cat_feedings" USING btree ("user_id","fed_at" DESC);

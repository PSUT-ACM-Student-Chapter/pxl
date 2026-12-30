ALTER TABLE "hiit_editions" ADD COLUMN IF NOT EXISTS "unlock_time" text DEFAULT '00:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "hiit_editions" ADD COLUMN IF NOT EXISTS "daily_recap_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hiit_days" ADD COLUMN IF NOT EXISTS "author_id" uuid REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "hiit_days" ADD COLUMN IF NOT EXISTS "unlock_at_override" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hiit_days" ADD COLUMN IF NOT EXISTS "allow_manual_check" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hiit_edition_members" (
	"edition_id" uuid NOT NULL REFERENCES "hiit_editions"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"role" text DEFAULT 'author' NOT NULL,
	"added_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiit_edition_members_edition_id_user_id_pk" PRIMARY KEY("edition_id","user_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hiit_edition_members_user_idx" ON "hiit_edition_members" USING btree ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hiit_editor_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL REFERENCES "hiit_editions"("id") ON DELETE cascade,
	"code" text NOT NULL UNIQUE,
	"role" text DEFAULT 'author' NOT NULL,
	"label" text NOT NULL,
	"max_uses" integer,
	"uses_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hiit_editor_invites_edition_idx" ON "hiit_editor_invites" USING btree ("edition_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hiit_editor_invite_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invite_id" uuid NOT NULL REFERENCES "hiit_editor_invites"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"redeemed_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hiit_editor_invite_redemptions_unique" ON "hiit_editor_invite_redemptions" USING btree ("invite_id","user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hiit_slot_claims" (
	"edition_id" uuid NOT NULL REFERENCES "hiit_editions"("id") ON DELETE cascade,
	"day_number" integer NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiit_slot_claims_edition_id_day_number_pk" PRIMARY KEY("edition_id","day_number")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hiit_participants" (
	"edition_id" uuid NOT NULL REFERENCES "hiit_editions"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"invited_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiit_participants_edition_id_user_id_pk" PRIMARY KEY("edition_id","user_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hiit_participants_user_idx" ON "hiit_participants" USING btree ("user_id");

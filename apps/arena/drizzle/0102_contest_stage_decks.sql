-- Live Stage Mode decks: server-locked draw seeds, reveal progress, and custom organizer hype slides (#668)

CREATE TABLE IF NOT EXISTS "contest_stage_decks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "contest_kind" text NOT NULL,
  "contest_id" uuid NOT NULL,
  "draw_seed" text NOT NULL,
  "draw_reveal_count" integer NOT NULL DEFAULT 0,
  "custom_slides" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "contest_stage_decks_target_uniq"
  ON "contest_stage_decks" ("contest_kind", "contest_id");

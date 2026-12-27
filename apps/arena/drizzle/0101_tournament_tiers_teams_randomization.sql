-- Configurable student skill tiers, Solo/Team tournaments, seeding modes, and onsite seat randomization (#667)

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "skill_tier" text,
  ADD COLUMN IF NOT EXISTS "cohort_tags" text[] NOT NULL DEFAULT '{}';--> statement-breakpoint

ALTER TABLE "tournaments"
  ADD COLUMN IF NOT EXISTS "participant_mode" text NOT NULL DEFAULT 'solo',
  ADD COLUMN IF NOT EXISTS "seeding_mode" text NOT NULL DEFAULT 'seeded',
  ADD COLUMN IF NOT EXISTS "draw_seed" text,
  ADD COLUMN IF NOT EXISTS "tier_config" jsonb NOT NULL DEFAULT '{}'::jsonb;--> statement-breakpoint

ALTER TABLE "tournament_players"
  ADD COLUMN IF NOT EXISTS "tier_override" text,
  ADD COLUMN IF NOT EXISTS "team_id" uuid REFERENCES "teams"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "seat_label" text,
  ADD COLUMN IF NOT EXISTS "roster_user_ids" uuid[] NOT NULL DEFAULT '{}';--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "tournament_players_tourney_team_uniq"
  ON "tournament_players" ("tournament_id", "team_id")
  WHERE "team_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tournament_players_team_idx"
  ON "tournament_players" ("team_id")
  WHERE "team_id" IS NOT NULL;--> statement-breakpoint

ALTER TABLE "tournament_matches"
  ADD COLUMN IF NOT EXISTS "team_a_id" uuid REFERENCES "teams"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "team_b_id" uuid REFERENCES "teams"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "seat_a" text,
  ADD COLUMN IF NOT EXISTS "seat_b" text;

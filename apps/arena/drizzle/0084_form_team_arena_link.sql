ALTER TABLE "form_teams" ADD COLUMN IF NOT EXISTS "arena_team_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "form_teams" ADD CONSTRAINT "form_teams_arena_team_id_teams_id_fk" FOREIGN KEY ("arena_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_teams_arena_team_idx" ON "form_teams" USING btree ("arena_team_id");
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "student_id" text;
--> statement-breakpoint
UPDATE "users"
SET "student_id" = COALESCE(
  substring(split_part(btrim(lower("email")), '@', 1) FROM '(?:^|[^0-9])(20[0-9]{6})(?:[^0-9]|$)'),
  substring(split_part(btrim(lower("email")), '@', 1) FROM '(?:^|[^0-9])([0-9]{7,10})(?:[^0-9]|$)')
)
WHERE "student_id" IS NULL
  AND split_part(btrim(lower("email")), '@', 2) = 'std.psut.edu.jo';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_student_id_idx" ON "users" USING btree ("student_id") WHERE "student_id" IS NOT NULL;

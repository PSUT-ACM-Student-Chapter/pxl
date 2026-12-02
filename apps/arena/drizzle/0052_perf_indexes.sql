CREATE INDEX IF NOT EXISTS "hiit_editions_status_starts_idx" ON "hiit_editions" USING btree ("status","starts_on");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "solves_problem_key_idx" ON "solves" USING btree ("problem_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tournament_matches_status_created_idx" ON "tournament_matches" USING btree ("tournament_id","status","created_at");
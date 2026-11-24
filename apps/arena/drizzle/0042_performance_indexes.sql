CREATE INDEX "code_runs_at_idx" ON "code_runs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "daily_solves_user_day_idx" ON "daily_solves" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "problems_contest_idx" ON "problems" USING btree ("contest_id");--> statement-breakpoint
CREATE INDEX "trainings_user_mode_idx" ON "trainings" USING btree ("user_id","mode","score");
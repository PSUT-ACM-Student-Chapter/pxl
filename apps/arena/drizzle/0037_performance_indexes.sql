CREATE INDEX "code_runs_at_idx" ON "code_runs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "daily_solves_user_day_idx" ON "daily_solves" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "duels_status_finished_idx" ON "duels" USING btree ("status","finished_at");--> statement-breakpoint
CREATE INDEX "duels_opponent_pending_idx" ON "duels" USING btree ("opponent_id","created_at") WHERE "duels"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "minidiv_players_user_idx" ON "minidiv_players" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "minidivs_status_ends_idx" ON "minidivs" USING btree ("status","ends_at");--> statement-breakpoint
CREATE INDEX "problems_contest_idx" ON "problems" USING btree ("contest_id");--> statement-breakpoint
CREATE INDEX "quests_solved_at_idx" ON "quests" USING btree ("solved_at") WHERE "quests"."status" = 'solved';--> statement-breakpoint
CREATE INDEX "quests_user_solved_idx" ON "quests" USING btree ("user_id","solved_at") WHERE "quests"."status" = 'solved';--> statement-breakpoint
CREATE INDEX "rating_changes_user_at_idx" ON "rating_changes" USING btree ("user_id","at");--> statement-breakpoint
CREATE INDEX "rating_changes_contest_idx" ON "rating_changes" USING btree ("contest_id");--> statement-breakpoint
CREATE INDEX "solves_user_solved_at_idx" ON "solves" USING btree ("user_id","solved_at");--> statement-breakpoint
CREATE INDEX "solves_user_contest_idx" ON "solves" USING btree ("user_id","contest_id");--> statement-breakpoint
CREATE INDEX "trainings_user_mode_idx" ON "trainings" USING btree ("user_id","mode","score");
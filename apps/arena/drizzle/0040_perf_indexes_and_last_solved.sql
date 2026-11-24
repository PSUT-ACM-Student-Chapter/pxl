ALTER TABLE "users" ADD COLUMN "last_solved_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "duels_opponent_status_created_idx" ON "duels" USING btree ("opponent_id","status","created_at");--> statement-breakpoint
CREATE INDEX "feedback_user_reply_updated_idx" ON "feedback" USING btree ("user_id","updated_at") WHERE "feedback"."reply" is not null;--> statement-breakpoint
CREATE INDEX "minidiv_players_user_idx" ON "minidiv_players" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "minidivs_status_idx" ON "minidivs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "quests_status_solved_at_idx" ON "quests" USING btree ("status","solved_at");--> statement-breakpoint
CREATE INDEX "quests_user_status_solved_at_idx" ON "quests" USING btree ("user_id","status","solved_at");--> statement-breakpoint
CREATE INDEX "rating_changes_user_at_idx" ON "rating_changes" USING btree ("user_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "solves_user_solved_at_idx" ON "solves" USING btree ("user_id","solved_at" DESC NULLS LAST);--> statement-breakpoint
UPDATE "users" u
SET "last_solved_at" = s.last_solved_at
FROM (SELECT "user_id", MAX("solved_at") AS last_solved_at FROM "solves" GROUP BY "user_id") s
WHERE u."id" = s."user_id";
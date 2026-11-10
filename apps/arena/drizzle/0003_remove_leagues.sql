-- Leagues were removed: drop League Crown badges (and any pins of them) and per-league weekly results.
DELETE FROM "user_badges" WHERE "badge_id" LIKE 'league-crown:%';--> statement-breakpoint
UPDATE "users" SET "showcase" = array(SELECT b FROM unnest("showcase") AS b WHERE b NOT LIKE 'league-crown:%') WHERE EXISTS (SELECT 1 FROM unnest("showcase") AS b WHERE b LIKE 'league-crown:%');--> statement-breakpoint
DELETE FROM "weekly_results" WHERE "scope" <> 'all';

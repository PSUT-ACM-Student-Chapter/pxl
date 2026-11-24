DROP INDEX "reviews_lecture_idx";--> statement-breakpoint
ALTER TABLE "lectures" ADD COLUMN "review_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_log_trainer_at_idx" ON "audit_log" USING btree ("trainer_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "lectures_semester_trainer_held_idx" ON "lectures" USING btree ("semester_id","trainer_id","held_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "lectures_open_idx" ON "lectures" USING btree ("closes_at") WHERE "lectures"."is_open" and "lectures"."attendance" is not null;--> statement-breakpoint
CREATE INDEX "rate_limits_expires_idx" ON "rate_limits" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "reviews_held_idx" ON "reviews" USING btree ("lecture_id") WHERE "reviews"."comment_status" = 'held';--> statement-breakpoint
UPDATE "lectures" l
SET "review_count" = r.n
FROM (SELECT "lecture_id", COUNT(*)::int AS n FROM "reviews" GROUP BY "lecture_id") r
WHERE l."id" = r."lecture_id";
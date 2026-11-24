CREATE INDEX "audit_log_trainer_at_idx" ON "audit_log" USING btree ("trainer_id","at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_at_idx" ON "audit_log" USING btree ("actor_id","at");--> statement-breakpoint
CREATE INDEX "lectures_open_idx" ON "lectures" USING btree ("closes_at") WHERE "lectures"."is_open" = true and "lectures"."attendance" is not null;--> statement-breakpoint
CREATE INDEX "lectures_trainer_sem_held_idx" ON "lectures" USING btree ("trainer_id","semester_id","held_on");--> statement-breakpoint
CREATE INDEX "rate_limits_expires_idx" ON "rate_limits" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "reviews_held_idx" ON "reviews" USING btree ("lecture_id") WHERE "reviews"."comment_status" = 'held';
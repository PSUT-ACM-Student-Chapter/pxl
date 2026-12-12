ALTER TABLE "lectures" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trainers" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "lectures_deleted_idx" ON "lectures" USING btree ("deleted_at") WHERE "lectures"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "reviews_deleted_idx" ON "reviews" USING btree ("deleted_at") WHERE "reviews"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "trainers_deleted_idx" ON "trainers" USING btree ("deleted_at") WHERE "trainers"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "roles_deleted_idx" ON "roles" USING btree ("deleted_at") WHERE "roles"."deleted_at" is not null;
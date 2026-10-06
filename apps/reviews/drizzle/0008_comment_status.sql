CREATE TYPE "public"."comment_flag" AS ENUM('filter', 'report');--> statement-breakpoint
CREATE TYPE "public"."comment_status" AS ENUM('visible', 'held', 'hidden');--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "comment_status" "comment_status" DEFAULT 'visible' NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "comment_flag" "comment_flag";--> statement-breakpoint
UPDATE "reviews" SET "comment_status" = 'hidden' WHERE "comment_hidden" = true;

ALTER TYPE "public"."level" RENAME VALUE 'beginner' TO 'level_0';--> statement-breakpoint
ALTER TYPE "public"."level" RENAME VALUE 'intermediate' TO 'level_1';--> statement-breakpoint
ALTER TYPE "public"."level" RENAME VALUE 'advanced' TO 'level_2';--> statement-breakpoint
ALTER TABLE "lectures" ALTER COLUMN "level" SET DEFAULT 'level_0';

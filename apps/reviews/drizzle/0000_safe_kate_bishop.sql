CREATE TYPE "public"."difficulty" AS ENUM('too_easy', 'just_right', 'too_hard');--> statement-breakpoint
CREATE TYPE "public"."level" AS ENUM('beginner', 'intermediate', 'advanced');--> statement-breakpoint
CREATE TABLE "lectures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trainer_id" uuid NOT NULL,
	"title" text NOT NULL,
	"level" "level" DEFAULT 'beginner' NOT NULL,
	"held_on" timestamp with time zone DEFAULT now() NOT NULL,
	"code" text NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"drive_file_id" text,
	"drive_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lecture_id" uuid NOT NULL,
	"clarity" integer NOT NULL,
	"pace" integer NOT NULL,
	"problems" integer NOT NULL,
	"engagement" integer NOT NULL,
	"preparation" integer NOT NULL,
	"overall" integer NOT NULL,
	"difficulty" "difficulty" NOT NULL,
	"liked" text,
	"improve" text,
	"submission_key" text NOT NULL,
	"created_on" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trainers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"drive_folder_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lectures" ADD CONSTRAINT "lectures_trainer_id_trainers_id_fk" FOREIGN KEY ("trainer_id") REFERENCES "public"."trainers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_lecture_id_lectures_id_fk" FOREIGN KEY ("lecture_id") REFERENCES "public"."lectures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lectures_code_idx" ON "lectures" USING btree ("code");--> statement-breakpoint
CREATE INDEX "lectures_trainer_idx" ON "lectures" USING btree ("trainer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_submission_idx" ON "reviews" USING btree ("lecture_id","submission_key");--> statement-breakpoint
CREATE INDEX "reviews_lecture_idx" ON "reviews" USING btree ("lecture_id");
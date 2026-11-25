CREATE TABLE "hiit_checks" (
	"user_id" uuid NOT NULL,
	"hiit_day_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiit_checks_user_id_hiit_day_id_pk" PRIMARY KEY("user_id","hiit_day_id")
);
--> statement-breakpoint
CREATE TABLE "hiit_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL,
	"day_number" integer NOT NULL,
	"day" text NOT NULL,
	"title" text NOT NULL,
	"topic" text,
	"url" text NOT NULL,
	"problem_key" text,
	"contest_id" integer,
	"group_code" text,
	"rating" integer,
	"note" text,
	"hints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"editorial" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hiit_editions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"subtitle" text DEFAULT 'A question a day keeps the moon away' NOT NULL,
	"description" text,
	"starts_on" text NOT NULL,
	"ends_on" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"discord_channel_id" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiit_editions_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "problem_ratings" (
	"problem_key" text PRIMARY KEY NOT NULL,
	"rating" integer NOT NULL,
	"set_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_lecture_done" (
	"user_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_lecture_done_user_id_item_id_pk" PRIMARY KEY("user_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "track_problem_checks" (
	"user_id" uuid NOT NULL,
	"track_problem_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_problem_checks_user_id_track_problem_id_pk" PRIMARY KEY("user_id","track_problem_id")
);
--> statement-breakpoint
CREATE TABLE "track_problems" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"role" text DEFAULT 'homework' NOT NULL,
	"url" text NOT NULL,
	"problem_key" text,
	"contest_id" integer,
	"group_code" text,
	"title" text NOT NULL,
	"rating" integer,
	"note" text,
	"hints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "status" text DEFAULT 'published' NOT NULL;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "position" integer;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "topics" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "evergreen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "lecture_id" uuid;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "prep_notes" text;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "live_code_url" text;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "review_url" text;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "review_summary" jsonb;--> statement-breakpoint
ALTER TABLE "track_items" ADD COLUMN "announced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "sort_mode" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "hiit_checks" ADD CONSTRAINT "hiit_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hiit_checks" ADD CONSTRAINT "hiit_checks_hiit_day_id_hiit_days_id_fk" FOREIGN KEY ("hiit_day_id") REFERENCES "public"."hiit_days"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hiit_days" ADD CONSTRAINT "hiit_days_edition_id_hiit_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."hiit_editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hiit_editions" ADD CONSTRAINT "hiit_editions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problem_ratings" ADD CONSTRAINT "problem_ratings_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_lecture_done" ADD CONSTRAINT "track_lecture_done_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_lecture_done" ADD CONSTRAINT "track_lecture_done_item_id_track_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."track_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_problem_checks" ADD CONSTRAINT "track_problem_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_problem_checks" ADD CONSTRAINT "track_problem_checks_track_problem_id_track_problems_id_fk" FOREIGN KEY ("track_problem_id") REFERENCES "public"."track_problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_problems" ADD CONSTRAINT "track_problems_item_id_track_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."track_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hiit_days_edition_num_idx" ON "hiit_days" USING btree ("edition_id","day_number");--> statement-breakpoint
CREATE INDEX "hiit_days_edition_day_idx" ON "hiit_days" USING btree ("edition_id","day");--> statement-breakpoint
CREATE INDEX "track_problems_item_idx" ON "track_problems" USING btree ("item_id","position");--> statement-breakpoint
CREATE INDEX "track_problems_key_idx" ON "track_problems" USING btree ("problem_key");--> statement-breakpoint
CREATE INDEX "track_items_lecture_idx" ON "track_items" USING btree ("lecture_id");
-- The site becomes an archive of semesters. Existing lectures go to Fall 2026,
-- the semester running when this shipped (same name and slug as the Arena's).
-- Hand-ordered: the column default needs current_semester_id(), which needs a
-- current semester.
CREATE TABLE "semesters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semesters_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "semesters_one_current_idx" ON "semesters" USING btree ("is_current") WHERE "semesters"."is_current";--> statement-breakpoint
INSERT INTO "semesters" ("slug", "name", "starts_at", "is_current")
	SELECT 'fall-2026', 'Fall 2026', LEAST('2026-09-01T00:00:00+03:00'::timestamptz, (SELECT min("held_on") FROM "lectures")), true;--> statement-breakpoint
CREATE OR REPLACE FUNCTION current_semester_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT "id" FROM "semesters" WHERE "is_current" LIMIT 1 $$;--> statement-breakpoint
ALTER TABLE "lectures" ADD COLUMN "semester_id" uuid DEFAULT current_semester_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "lectures" ADD CONSTRAINT "lectures_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lectures_semester_idx" ON "lectures" USING btree ("semester_id");

CREATE TABLE IF NOT EXISTS "user_cf_handle_aliases" (
	"handle_lower" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"handle" text NOT NULL,
	"renamed_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_cf_handle_aliases_user_idx" ON "user_cf_handle_aliases" USING btree ("user_id");--> statement-breakpoint
-- Preserve previously drifted cf_handle_lower values as aliases before repairing them.
INSERT INTO "user_cf_handle_aliases" ("handle_lower", "user_id", "handle")
SELECT u."cf_handle_lower", u."id", u."cf_handle_lower"
FROM "users" u
WHERE u."cf_handle" IS NOT NULL
  AND u."cf_handle_lower" IS NOT NULL
  AND lower(u."cf_handle") <> u."cf_handle_lower"
  AND NOT EXISTS (
    SELECT 1 FROM "users" other
    WHERE other."cf_handle_lower" = lower(u."cf_handle")
      AND other."id" <> u."id"
  )
ON CONFLICT ("handle_lower") DO NOTHING;--> statement-breakpoint
-- Repair drifted rows where applyInfo updated cf_handle without updating cf_handle_lower.
UPDATE "users" u
SET "cf_handle_lower" = lower(u."cf_handle")
WHERE u."cf_handle" IS NOT NULL
  AND u."cf_handle_lower" IS DISTINCT FROM lower(u."cf_handle")
  AND NOT EXISTS (
    SELECT 1 FROM "users" other
    WHERE other."cf_handle_lower" = lower(u."cf_handle")
      AND other."id" <> u."id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "users" dup
    WHERE dup."cf_handle" IS NOT NULL
      AND lower(dup."cf_handle") = lower(u."cf_handle")
      AND dup."id" < u."id"
  );--> statement-breakpoint
-- Active handles always win over historical aliases.
DELETE FROM "user_cf_handle_aliases" a
USING "users" u
WHERE u."cf_handle_lower" = a."handle_lower";

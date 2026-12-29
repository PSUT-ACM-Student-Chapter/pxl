ALTER TABLE "duels" ADD COLUMN IF NOT EXISTS "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "duels" ADD COLUMN IF NOT EXISTS "challenger_accepted_at" timestamp with time zone;
ALTER TABLE "duels" ADD COLUMN IF NOT EXISTS "opponent_accepted_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "duels_created_by_status_idx"
  ON "duels" ("created_by_id", "status")
  WHERE "created_by_id" IS NOT NULL;

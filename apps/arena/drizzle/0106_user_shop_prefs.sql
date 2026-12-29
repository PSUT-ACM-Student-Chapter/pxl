ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "shop_prefs" jsonb;
CREATE INDEX IF NOT EXISTS "hiit_days_active_problem_key_idx"
  ON "hiit_days" ("problem_key")
  WHERE "deleted_at" IS NULL AND "problem_key" IS NOT NULL;

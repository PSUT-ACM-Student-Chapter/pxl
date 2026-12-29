ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "seed_by" text DEFAULT 'cf' NOT NULL CHECK ("seed_by" IN ('cf', 'arena'));

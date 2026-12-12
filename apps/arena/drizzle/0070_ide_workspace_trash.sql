ALTER TABLE "ide_workspaces" ADD COLUMN IF NOT EXISTS "trash" jsonb DEFAULT '[]'::jsonb NOT NULL;

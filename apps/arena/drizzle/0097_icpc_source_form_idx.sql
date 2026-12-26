CREATE INDEX IF NOT EXISTS "icpc_contests_source_form_idx" ON "icpc_contests" USING btree ("source_form_id") WHERE "icpc_contests"."source_form_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "icpc_clarification_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL REFERENCES "icpc_contests"("id") ON DELETE cascade,
	"clarification_id" text NOT NULL,
	"claimed_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "icpc_clar_claims_contest_clar_uniq" ON "icpc_clarification_claims" USING btree ("contest_id","clarification_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_clar_claims_contest_idx" ON "icpc_clarification_claims" USING btree ("contest_id");

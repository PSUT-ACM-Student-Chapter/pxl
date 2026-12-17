-- Approval-gated ICPC judge onboarding requests, temporary Lab PC passes,
-- and time-boxed per-contest DOMjudge (`judge.psutacm.com`) access grants.
CREATE TABLE IF NOT EXISTS "icpc_judge_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "contest_id" uuid NOT NULL REFERENCES "public"."icpc_contests"("id") ON DELETE cascade ON UPDATE no action,
  "mode" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "display_name" text NOT NULL,
  "email" text,
  "user_id" uuid REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
  "is_external_guest" boolean DEFAULT false NOT NULL,
  "grant_domjudge" boolean DEFAULT false NOT NULL,
  "pairing_code" text NOT NULL,
  "client_token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_at" timestamp with time zone,
  "decided_by" uuid REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
  "decided_by_name" text,
  "revoked_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_judge_requests_contest_status_idx" ON "icpc_judge_requests" USING btree ("contest_id", "status", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_judge_requests_user_idx" ON "icpc_judge_requests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "icpc_judge_requests_domjudge_idx" ON "icpc_judge_requests" USING btree ("grant_domjudge", "status", "expires_at");--> statement-breakpoint

-- Allow Lab PC temporary judge passes (no Arena user row) to claim clarifications safely.
ALTER TABLE "icpc_clarification_claims" ALTER COLUMN "claimed_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "icpc_clarification_claims" ADD COLUMN IF NOT EXISTS "claimed_by_seat_id" uuid REFERENCES "public"."icpc_judge_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icpc_clarification_claims" ADD COLUMN IF NOT EXISTS "claimed_by_name" text;--> statement-breakpoint
ALTER TABLE "icpc_submission_reviews" ADD COLUMN IF NOT EXISTS "reviewed_by_name" text;

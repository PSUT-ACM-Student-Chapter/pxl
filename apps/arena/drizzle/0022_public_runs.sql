CREATE TABLE "public_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visitor" text NOT NULL,
	"language" text NOT NULL,
	"ok" boolean NOT NULL,
	"ms" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "public_runs_at_idx" ON "public_runs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "public_runs_visitor_idx" ON "public_runs" USING btree ("visitor","at");
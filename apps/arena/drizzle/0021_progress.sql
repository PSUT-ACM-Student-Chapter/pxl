CREATE TABLE "problem_tries" (
	"user_id" uuid NOT NULL,
	"problem_key" text NOT NULL,
	"wrong" integer DEFAULT 0 NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_submission_id" bigint NOT NULL,
	CONSTRAINT "problem_tries_user_id_problem_key_pk" PRIMARY KEY("user_id","problem_key")
);
--> statement-breakpoint
ALTER TABLE "solves" ADD COLUMN "help" boolean;--> statement-breakpoint
ALTER TABLE "problem_tries" ADD CONSTRAINT "problem_tries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
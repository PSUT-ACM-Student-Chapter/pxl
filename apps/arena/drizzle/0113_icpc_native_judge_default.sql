-- Additive migration for #833: flip icpc_contests.judge_backend default from legacy 'domjudge' to 'native'.
-- Existing rows keep their stored judge_backend value untouched.

ALTER TABLE "icpc_contests" ALTER COLUMN "judge_backend" SET DEFAULT 'native';
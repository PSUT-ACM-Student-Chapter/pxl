-- High-churn ICPC judging queue & scoreboard Postgres 16 autovacuum + page-headroom tuning (#529).
-- Aggressive autovacuum (5% scale factor) prevents MVCC dead-tuple bloat on judge_jobs / judge_workers / icpc_submissions
-- during live bursts and rejudges; fillfactor reserves page headroom for non-indexed progress/slot updates.
ALTER TABLE "judge_jobs" SET (
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.05,
  autovacuum_vacuum_threshold = 50,
  fillfactor = 85
);--> statement-breakpoint
ALTER TABLE "icpc_submissions" SET (
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.05,
  autovacuum_vacuum_threshold = 50
);--> statement-breakpoint
ALTER TABLE "judge_workers" SET (
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.05,
  autovacuum_vacuum_threshold = 20,
  fillfactor = 80
);

package engine

import (
	"fmt"
	"strings"
	"time"
)

// InvariantCheck represents one hard correctness check displayed in the Results tab and reports.
type InvariantCheck struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Status  string `json:"status"` // pass, fail, pending, not_applicable
	Detail  string `json:"detail"`
	Current string `json:"current"`
	Target  string `json:"target"`
}

// ComputeInvariants evaluates the 5 hard ICPC Lab correctness invariants against the current snapshot.
func ComputeInvariants(s Snapshot) []InvariantCheck {
	checks := make([]InvariantCheck, 0, 5)

	// 1. Zero stuck pending submissions (only fails when stopped/drained and pending > 0)
	stuckStatus := "pending"
	stuckDetail := "Waiting for submissions to be sent."
	if s.Stats.SubmittedOK > 0 {
		if s.Stats.PendingCount == 0 {
			stuckStatus = "pass"
			stuckDetail = "All tracked submissions reached a final verdict."
		} else if s.Running {
			stuckStatus = "pending"
			stuckDetail = fmt.Sprintf("%d submissions currently judging in flight.", s.Stats.PendingCount)
		} else {
			stuckStatus = "fail"
			stuckDetail = fmt.Sprintf("%d submissions still pending after load stopped.", s.Stats.PendingCount)
		}
	}
	checks = append(checks, InvariantCheck{
		ID:      "zero_stuck",
		Title:   "Zero Stuck Submissions",
		Status:  stuckStatus,
		Detail:  stuckDetail,
		Current: fmt.Sprintf("%d pending", s.Stats.PendingCount),
		Target:  "0 after drain",
	})

	// 2. Zero lost / failed submit HTTP requests (excluding expected 429 cooldowns)
	lossStatus := "pending"
	lossDetail := "No submissions sent yet."
	if s.Stats.SubmitAttempts > 0 {
		if s.Stats.SubmitServerErrors == 0 && s.Stats.SubmitNetworkErrors == 0 {
			lossStatus = "pass"
			lossDetail = fmt.Sprintf("%d/%d submissions accepted cleanly (dedup retries verified: %d).", s.Stats.SubmittedOK, s.Stats.SubmitAttempts, s.Stats.DedupVerified)
		} else {
			lossStatus = "fail"
			lossDetail = fmt.Sprintf("%d 5xx errors and %d network drops during submission.", s.Stats.SubmitServerErrors, s.Stats.SubmitNetworkErrors)
		}
	}
	checks = append(checks, InvariantCheck{
		ID:      "zero_lost",
		Title:   "Zero Lost Submissions",
		Status:  lossStatus,
		Detail:  lossDetail,
		Current: fmt.Sprintf("%d errors", s.Stats.SubmitServerErrors+s.Stats.SubmitNetworkErrors),
		Target:  "0 server/network errors",
	})

	// 3. 100% Ground-truth verdict accuracy
	accStatus := "pending"
	accDetail := "Waiting for verdicts to return."
	accPct := 100.0
	if s.Stats.VerdictsReceived > 0 {
		accPct = float64(s.Stats.VerdictsMatched) * 100.0 / float64(s.Stats.VerdictsReceived)
		if s.Stats.VerdictsMismatched == 0 {
			accStatus = "pass"
			accDetail = fmt.Sprintf("All %d verdicts matched ground truth (AC/WA/TLE/MLE/RTE/CE/Killer).", s.Stats.VerdictsReceived)
		} else {
			accStatus = "fail"
			accDetail = fmt.Sprintf("%d/%d verdicts did not match expected ground truth!", s.Stats.VerdictsMismatched, s.Stats.VerdictsReceived)
		}
	}
	checks = append(checks, InvariantCheck{
		ID:      "verdict_accuracy",
		Title:   "Ground-Truth Verdict Accuracy",
		Status:  accStatus,
		Detail:  accDetail,
		Current: fmt.Sprintf("%.1f%% (%d/%d)", accPct, s.Stats.VerdictsMatched, s.Stats.VerdictsReceived),
		Target:  "100.0%",
	})

	// 4. Cloud <-> LAN Scoreboard Parity
	parityStatus := "not_applicable"
	parityDetail := "Connect a LAN Arena URL in the manifest to verify Cloud <-> LAN scoreboard parity."
	parityCurrent := "N/A"
	if s.Parity.Configured {
		if s.Parity.CheckedAt.IsZero() {
			parityStatus = "pending"
			parityDetail = "Waiting for first Cloud <-> LAN scoreboard check."
			parityCurrent = "checking..."
		} else if s.Parity.Error != "" {
			parityStatus = "fail"
			parityDetail = "Parity check error: " + s.Parity.Error
			parityCurrent = "unreachable"
		} else if s.Parity.Matched {
			parityStatus = "pass"
			parityDetail = fmt.Sprintf("Cloud (%d teams) and LAN (%d teams) scoreboards are 100%% identical.", s.Parity.CloudTeams, s.Parity.LanTeams)
			parityCurrent = "100% match"
		} else {
			parityStatus = "fail"
			parityDetail = fmt.Sprintf("%d team ranking/score differences between Cloud and LAN.", s.Parity.MismatchCount)
			parityCurrent = fmt.Sprintf("%d diffs", s.Parity.MismatchCount)
		}
	}
	checks = append(checks, InvariantCheck{
		ID:      "scoreboard_parity",
		Title:   "Cloud <-> LAN Scoreboard Parity",
		Status:  parityStatus,
		Detail:  parityDetail,
		Current: parityCurrent,
		Target:  "0 diffs",
	})

	// 5. Zombie Worker 409 Epoch Fencing
	zStatus := "not_applicable"
	zDetail := "Spawn a Rogue Zombie Worker in Chaos tab to test epoch fencing."
	zCurrent := "not run"
	if s.Zombie.JobsClaimed > 0 || s.Zombie.Fenced409Count > 0 || s.Zombie.QuarantinedSeen {
		if s.Zombie.Fenced409Count > 0 || s.Zombie.QuarantinedSeen {
			zStatus = "pass"
			zDetail = fmt.Sprintf("Arena fenced %d stale epoch attempts (quarantined: %v).", s.Zombie.Fenced409Count, s.Zombie.QuarantinedSeen)
			zCurrent = fmt.Sprintf("%d fenced (409)", s.Zombie.Fenced409Count)
		} else {
			zStatus = "pending"
			zDetail = fmt.Sprintf("Zombie claimed %d job(s); waiting for lease revocation & 409 check.", s.Zombie.JobsClaimed)
			zCurrent = fmt.Sprintf("%d claimed", s.Zombie.JobsClaimed)
		}
	}
	checks = append(checks, InvariantCheck{
		ID:      "zombie_fencing",
		Title:   "Rogue Worker Epoch Fencing",
		Status:  zStatus,
		Detail:  zDetail,
		Current: zCurrent,
		Target:  "HTTP 409 Conflict / Quarantine",
	})

	return checks
}

// RenderMarkdownReport renders a clean, GitHub-ready benchmark & chaos report.
func RenderMarkdownReport(s Snapshot) string {
	var b strings.Builder
	b.WriteString("# PXL ICPC Lab — Benchmark & Chaos Report\n\n")
	b.WriteString(fmt.Sprintf("- **Generated:** `%s`\n", time.Now().UTC().Format(time.RFC3339)))
	b.WriteString(fmt.Sprintf("- **Target Arena:** `%s`\n", s.ManifestSummary.TargetURL))
	if s.ManifestSummary.LanURL != "" {
		b.WriteString(fmt.Sprintf("- **LAN Arena:** `%s`\n", s.ManifestSummary.LanURL))
	}
	b.WriteString(fmt.Sprintf("- **Contest:** `%s` (%d problems, %d teams)\n", s.ManifestSummary.ContestSlug, s.ManifestSummary.ProblemCount, s.ManifestSummary.TeamCount))
	b.WriteString(fmt.Sprintf("- **Load Config:** `%d subs/min`, `%d spectators`, `%d IDE runs/min`\n\n", s.Config.SubsPerMin, s.Config.SpectatorCount, s.Config.IdeRunsPerMin))

	if s.BreakingPoint != nil {
		b.WriteString("## Breaking Point (Auto-Ramp)\n\n")
		b.WriteString(fmt.Sprintf("- **Status:** %s\n", s.BreakingPoint.Reason))
		b.WriteString(fmt.Sprintf("- **Peak Stable Rate:** `%d subs/min`\n", s.BreakingPoint.PeakStableSubsPerMin))
		b.WriteString(fmt.Sprintf("- **Breached At:** `%d subs/min` (p99=`%dms`, errorRate=`%.2f%%`)\n\n", s.BreakingPoint.BreachSubsPerMin, s.BreakingPoint.P99VerdictMs, s.BreakingPoint.ErrorRatePct))
	}

	b.WriteString("## Throughput & Latency Summary\n\n")
	b.WriteString("| Metric | Value |\n| --- | --- |\n")
	b.WriteString(fmt.Sprintf("| Submissions Accepted | %d / %d attempts |\n", s.Stats.SubmittedOK, s.Stats.SubmitAttempts))
	b.WriteString(fmt.Sprintf("| Dedup Failover Retries Verified | %d |\n", s.Stats.DedupVerified))
	b.WriteString(fmt.Sprintf("| Verdicts Received | %d (pending: %d) |\n", s.Stats.VerdictsReceived, s.Stats.PendingCount))
	b.WriteString(fmt.Sprintf("| Submit HTTP Latency (p50 / p95 / p99) | %dms / %dms / %dms |\n", s.Stats.SubmitP50Ms, s.Stats.SubmitP95Ms, s.Stats.SubmitP99Ms))
	b.WriteString(fmt.Sprintf("| End-to-End Verdict Latency (p50 / p95 / p99) | %dms / %dms / %dms |\n", s.Stats.VerdictP50Ms, s.Stats.VerdictP95Ms, s.Stats.VerdictP99Ms))
	b.WriteString(fmt.Sprintf("| Live SSE Spectators | %d connected (%d evicted, %d reconnects) |\n", s.Stats.SSEConnected, s.Stats.SSEEvicted, s.Stats.SSEReconnects))
	b.WriteString(fmt.Sprintf("| Public IDE Runs | %d ok / %d shed (503) / %d rate-limited (429) |\n\n", s.Stats.IdeOK, s.Stats.IdeShed503, s.Stats.IdeRateLimited429))

	b.WriteString("## Correctness Invariants\n\n")
	b.WriteString("| Invariant | Status | Measured | Target | Detail |\n| --- | --- | --- | --- | --- |\n")
	for _, inv := range s.Invariants {
		b.WriteString(fmt.Sprintf("| %s | **%s** | `%s` | `%s` | %s |\n", inv.Title, strings.ToUpper(inv.Status), inv.Current, inv.Target, inv.Detail))
	}

	if len(s.Stats.VerdictCounts) > 0 {
		b.WriteString("\n## Verdict Breakdown\n\n")
		b.WriteString("| Verdict | Count |\n| --- | --- |\n")
		for _, k := range []string{"AC", "WA", "TLE", "MLE", "RTE", "CE", "PENDING"} {
			if c, ok := s.Stats.VerdictCounts[k]; ok && c > 0 {
				b.WriteString(fmt.Sprintf("| %s | %d |\n", k, c))
			}
		}
	}

	if len(s.VerdictMismatches) > 0 {
		b.WriteString("\n## Verdict Mismatches (Investigate)\n\n")
		for _, m := range s.VerdictMismatches {
			b.WriteString(fmt.Sprintf("- Submission `%s` (%s): expected `%s`, got `%s`\n", m.SubmissionID, m.SolutionID, m.Expected, m.Actual))
		}
	}

	return b.String()
}

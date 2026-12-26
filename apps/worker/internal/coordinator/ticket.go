package coordinator

import (
	"errors"
	"net/url"
	"strings"
	"time"
)

const (
	// DefaultMaxQueueSize caps in-memory metadata tickets (~200 bytes each => ~2 MB RAM).
	DefaultMaxQueueSize = 10_000
	// DefaultRefillBatchSize is the max number of tiny IDs loaded per sliding-window refill.
	DefaultRefillBatchSize = 500
	// DefaultRefillLowWater triggers a sliding-window refill when queued count drops below this.
	DefaultRefillLowWater = 250
	// DefaultGraceWindow prevents duplicate judging by letting running workers heartbeat on restart.
	DefaultGraceWindow = 7 * time.Second
	// DefaultLeaseTTL aligns with Arena's 15s progress-coupled worker lease duration.
	DefaultLeaseTTL = 15 * time.Second
	// DefaultHardDeadline is the non-extendable upper bound for any single judging attempt.
	DefaultHardDeadline = 3 * time.Minute
	// DefaultMaxFailures marks a job as poison-pill after repeated worker crashes.
	DefaultMaxFailures = 3
)

var (
	ErrQueueFull        = errors.New("coordinator queue capacity exceeded")
	ErrInvalidTicket    = errors.New("invalid ticket metadata")
	ErrStaleEpoch       = errors.New("stale attempt_epoch or lease expired")
	ErrUnauthorized     = errors.New("unauthorized coordinator request")
	ErrInvalidWorkerReq = errors.New("invalid worker request")
	ErrInvalidArenaURL  = errors.New("invalid arena base URL")
)

// ValidateArenaURL strictly validates an Arena HTTP(S) base URL (no credentials, query, or fragment).
func ValidateArenaURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", ErrInvalidArenaURL
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", ErrInvalidArenaURL
	}
	return strings.TrimRight(u.String(), "/"), nil
}

// Ticket holds ONLY tiny routing/fairness metadata (~200 bytes) — never source code or testcases.
type Ticket struct {
	JobID          string `json:"jobId"`
	Kind           string `json:"kind"` // submission, shadow_testcase, ide_run
	ContestID      string `json:"contestId,omitempty"`
	SubmissionID   string `json:"submissionId,omitempty"`
	ProblemID      string `json:"problemId,omitempty"`
	ManifestSha256 string `json:"manifestSha256,omitempty"`
	SourceSha256   string `json:"sourceSha256,omitempty"`
	TeamID         string `json:"teamId,omitempty"`
	Priority       int    `json:"priority"`     // 0=P0 .. 3=P3
	RequiredPool   string `json:"requiredPool"` // reference, official, ide, emergency, any
	AttemptEpoch   int    `json:"attemptEpoch"`
	EnqueuedAtMs   int64  `json:"enqueuedAtMs,omitempty"`
}

// Validate sanitizes and validates a metadata ticket, enforcing bounded string lengths.
func (t *Ticket) Validate(nowMs int64) error {
	t.JobID = strings.TrimSpace(t.JobID)
	if t.JobID == "" || len(t.JobID) > 64 {
		return ErrInvalidTicket
	}
	t.Kind = strings.TrimSpace(t.Kind)
	if t.Kind == "" {
		t.Kind = "submission"
	}
	switch t.Kind {
	case "submission", "shadow_testcase", "ide_run":
	default:
		return ErrInvalidTicket
	}
	if len(t.ContestID) > 64 || len(t.SubmissionID) > 64 || len(t.ProblemID) > 64 || len(t.TeamID) > 64 {
		return ErrInvalidTicket
	}
	if len(t.ManifestSha256) > 64 || len(t.SourceSha256) > 64 {
		return ErrInvalidTicket
	}
	if t.Priority < 0 {
		t.Priority = 0
	}
	if t.Priority > 3 {
		t.Priority = 3
	}
	t.RequiredPool = strings.TrimSpace(t.RequiredPool)
	if t.RequiredPool == "" {
		t.RequiredPool = "official"
	}
	switch t.RequiredPool {
	case "reference", "official", "ide", "emergency", "any":
	default:
		return ErrInvalidTicket
	}
	if t.AttemptEpoch < 0 {
		t.AttemptEpoch = 0
	}
	if t.EnqueuedAtMs <= 0 {
		t.EnqueuedAtMs = nowMs
	}
	return nil
}

// ClaimRequest is sent by a worker (or Arena proxy) to claim up to MaxJobs metadata tickets.
type ClaimRequest struct {
	WorkerID        string   `json:"workerId"`
	Pool            string   `json:"pool"` // reference, official, ide, emergency
	EligiblePools   []string `json:"eligiblePools,omitempty"`
	ScopedContestID string   `json:"scopedContestId,omitempty"`
	WarmProblems    []string `json:"warmProblems,omitempty"`
	MaxJobs         int      `json:"maxJobs,omitempty"`
	WaitMs          int      `json:"waitMs,omitempty"`
}

// ClaimedTicket is returned to a worker when a ticket is leased.
type ClaimedTicket struct {
	Ticket
	LeaseTTLMs       int   `json:"leaseTtlMs"`
	LeaseExpiresAtMs int64 `json:"leaseExpiresAtMs"`
	HardDeadlineAtMs int64 `json:"hardDeadlineAtMs"`
	QueuedDepthAfter int   `json:"queuedDepthAfter"`
}

// HeartbeatRequest renews an active lease or adopts an in-flight job during startup grace.
type HeartbeatRequest struct {
	JobID         string `json:"jobId"`
	WorkerID      string `json:"workerId"`
	AttemptEpoch  int    `json:"attemptEpoch"`
	Stage         string `json:"stage"`
	ProgressIndex int    `json:"progressIndex"`
	TotalCases    int    `json:"totalCases,omitempty"`
	ContestID     string `json:"contestId,omitempty"`
	RequiredPool  string `json:"requiredPool,omitempty"`
	Priority      int    `json:"priority,omitempty"`
}

// AckRequest removes a completed or canceled job from the coordinator's active lease table.
type AckRequest struct {
	JobID        string `json:"jobId"`
	WorkerID     string `json:"workerId,omitempty"`
	AttemptEpoch int    `json:"attemptEpoch"`
}

// NackRequest returns a failed job to the queue (or marks it poison-pill once max failures hit).
// When Release is true, the job is returned to queued without incrementing failureCount (e.g. benign CAS miss).
type NackRequest struct {
	JobID        string `json:"jobId"`
	WorkerID     string `json:"workerId"`
	AttemptEpoch int    `json:"attemptEpoch"`
	Reason       string `json:"reason,omitempty"`
	RequeuePool  string `json:"requeuePool,omitempty"` // optional pool escalation e.g. "reference"
	Release      bool   `json:"release,omitempty"`
}

// Stats reports bounded health and utilization metrics for /healthz.
type Stats struct {
	Queued            int   `json:"queued"`
	PendingReconcile  int   `json:"pendingReconcile"`
	Running           int   `json:"running"`
	ActiveWaiters     int   `json:"activeWaiters"`
	MaxQueueSize      int   `json:"maxQueueSize"`
	InGraceWindow     bool  `json:"inGraceWindow"`
	GraceRemainingMs  int64 `json:"graceRemainingMs"`
	TotalEnqueued     int64 `json:"totalEnqueued"`
	TotalClaimed      int64 `json:"totalClaimed"`
	TotalAcked        int64 `json:"totalAcked"`
	TotalAdopted      int64 `json:"totalAdopted"`
	TotalReaped       int64 `json:"totalReaped"`
	TotalPoisonPills  int64 `json:"totalPoisonPills"`
	TotalRefills      int64 `json:"totalRefills"`
}

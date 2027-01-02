package coordinator

import (
	"container/heap"
	"context"
	"sync"
	"time"
)

// Config tunes memory caps, lease deadlines, startup reconciliation grace, and sliding-window refills.
type Config struct {
	MaxQueueSize    int
	GraceWindow     time.Duration
	LeaseTTL        time.Duration
	HardDeadline    time.Duration
	MaxFailures     int
	RefillLowWater  int
	RefillBatchSize int
	// Now overrides wall clock in deterministic tests.
	Now func() time.Time
	// OnRefillNeeded is invoked asynchronously when queued tickets fall below RefillLowWater.
	OnRefillNeeded func()
}

func (c *Config) withDefaults() Config {
	out := *c
	if out.MaxQueueSize <= 0 {
		out.MaxQueueSize = DefaultMaxQueueSize
	}
	if out.GraceWindow < 0 {
		out.GraceWindow = 0
	}
	if out.LeaseTTL <= 0 {
		out.LeaseTTL = DefaultLeaseTTL
	}
	if out.HardDeadline <= 0 {
		out.HardDeadline = DefaultHardDeadline
	}
	if out.MaxFailures <= 0 {
		out.MaxFailures = DefaultMaxFailures
	}
	if out.RefillLowWater <= 0 {
		out.RefillLowWater = DefaultRefillLowWater
	}
	if out.RefillBatchSize <= 0 {
		out.RefillBatchSize = DefaultRefillBatchSize
	}
	if out.Now == nil {
		out.Now = time.Now
	}
	return out
}

type jobState int

const (
	stateQueued jobState = iota
	statePendingReconcile
	stateRunning
)

type jobEntry struct {
	ticket         Ticket
	state          jobState
	failureCount   int
	workerID       string
	stage          string
	progressIndex  int
	totalCases     int
	leaseExpiresAt time.Time
	hardDeadlineAt time.Time
	heapIdx        int
}

// leaseHeap is an O(log N) min-heap ordered by earliest lease expiration.
type leaseHeap []*jobEntry

func (h leaseHeap) Len() int           { return len(h) }
func (h leaseHeap) Less(i, j int) bool { return h[i].leaseExpiresAt.Before(h[j].leaseExpiresAt) }
func (h leaseHeap) Swap(i, j int) {
	h[i], h[j] = h[j], h[i]
	h[i].heapIdx = i
	h[j].heapIdx = j
}
func (h *leaseHeap) Push(x any) {
	e := x.(*jobEntry)
	e.heapIdx = len(*h)
	*h = append(*h, e)
}
func (h *leaseHeap) Pop() any {
	old := *h
	n := len(old)
	e := old[n-1]
	old[n-1] = nil
	e.heapIdx = -1
	*h = old[:n-1]
	return e
}

// teamBucket holds queued job IDs for a single team inside one priority lane (for DRR fairness).
type teamBucket struct {
	teamKey string
	jobIDs  []string
	served  int
}

type priorityLane struct {
	order   []string
	buckets map[string]*teamBucket
	cursor  int
}

func newPriorityLane() *priorityLane {
	return &priorityLane{buckets: make(map[string]*teamBucket)}
}

func (l *priorityLane) minServed() int {
	minVal := 0
	first := true
	for _, b := range l.buckets {
		if len(b.jobIDs) == 0 {
			continue
		}
		if first || b.served < minVal {
			minVal = b.served
			first = false
		}
	}
	return minVal
}

func (l *priorityLane) enqueue(teamKey, jobID string) {
	b, ok := l.buckets[teamKey]
	if !ok {
		b = &teamBucket{teamKey: teamKey, served: l.minServed()}
		l.buckets[teamKey] = b
		l.order = append(l.order, teamKey)
	}
	b.jobIDs = append(b.jobIDs, jobID)
}

func (l *priorityLane) remove(teamKey, jobID string) (bucketRemoved bool) {
	b, ok := l.buckets[teamKey]
	if !ok {
		return false
	}
	for i, id := range b.jobIDs {
		if id == jobID {
			if i == 0 {
				// O(1) front pop avoids O(N^2) shifting on large single-team/_anon rejudge queues.
				b.jobIDs[0] = ""
				b.jobIDs = b.jobIDs[1:]
				if cap(b.jobIDs) > 64 && len(b.jobIDs)*4 < cap(b.jobIDs) {
					compacted := make([]string, len(b.jobIDs))
					copy(compacted, b.jobIDs)
					b.jobIDs = compacted
				}
			} else {
				copy(b.jobIDs[i:], b.jobIDs[i+1:])
				b.jobIDs[len(b.jobIDs)-1] = ""
				b.jobIDs = b.jobIDs[:len(b.jobIDs)-1]
			}
			break
		}
	}
	if len(b.jobIDs) == 0 {
		delete(l.buckets, teamKey)
		for i, k := range l.order {
			if k == teamKey {
				copy(l.order[i:], l.order[i+1:])
				l.order[len(l.order)-1] = ""
				l.order = l.order[:len(l.order)-1]
				if l.cursor > i && l.cursor > 0 {
					l.cursor--
				}
				if l.cursor >= len(l.order) {
					l.cursor = 0
				}
				return true
			}
		}
	}
	return false
}

type waiter struct {
	workerID        string
	pool            string
	eligiblePools   map[string]struct{}
	scopedContestID string
	warmSet         map[string]struct{}
	ch              chan struct{}
}

// Broker is a thread-safe, bounded-memory job coordinator with DRR per-team fairness,
// HRW warm-worker routing, O(log N) lease expiration, instant <1ms dispatch wakeups,
// and startup reconciliation grace protection.
type Broker struct {
	cfg        Config
	mu         sync.Mutex
	graceUntil time.Time
	graceDone  bool

	jobs              map[string]*jobEntry
	lanes             [4]*priorityLane
	queuedCount       int
	queuedByPool      map[string]int
	reconcileIDs      []string
	leases            leaseHeap
	waiters           map[*waiter]struct{}
	recentWorkers     map[string]time.Time
	reaperTimer       *time.Timer
	reaperArmedFor    time.Time
	graceTimer        *time.Timer
	closed            bool
	refillScheduled   bool
	nextRefillAllowed time.Time

	totalEnqueued    int64
	totalClaimed     int64
	totalAcked       int64
	totalAdopted     int64
	totalReaped      int64
	totalPoisonPills int64
	totalRefills     int64
}

func NewBroker(cfg Config) *Broker {
	c := cfg.withDefaults()
	now := c.Now()
	b := &Broker{
		cfg:           c,
		graceUntil:    now.Add(c.GraceWindow),
		graceDone:     c.GraceWindow == 0,
		jobs:          make(map[string]*jobEntry, 256),
		queuedByPool:  make(map[string]int, 5),
		waiters:       make(map[*waiter]struct{}),
		recentWorkers: make(map[string]time.Time, 64),
	}
	for i := 0; i < 4; i++ {
		b.lanes[i] = newPriorityLane()
	}
	heap.Init(&b.leases)
	if !b.graceDone {
		b.graceTimer = time.AfterFunc(c.GraceWindow, func() {
			b.ReleaseGraceWindow()
		})
	}
	return b
}

func (b *Broker) addQueuedLocked(t Ticket) {
	b.lanes[t.Priority].enqueue(teamKeyFor(t), t.JobID)
	b.queuedCount++
	b.queuedByPool[t.RequiredPool]++
}

func (b *Broker) removeQueuedLocked(t Ticket) bool {
	removed := b.lanes[t.Priority].remove(teamKeyFor(t), t.JobID)
	if b.queuedCount > 0 {
		b.queuedCount--
	}
	if n := b.queuedByPool[t.RequiredPool]; n > 1 {
		b.queuedByPool[t.RequiredPool] = n - 1
	} else {
		delete(b.queuedByPool, t.RequiredPool)
	}
	return removed
}

func (b *Broker) hasPoolQueuedLocked(workerPool string, eligiblePools map[string]struct{}) bool {
	if b.queuedCount == 0 {
		return false
	}
	if len(eligiblePools) > 0 {
		for p := range eligiblePools {
			if b.queuedByPool[p] > 0 {
				return true
			}
		}
		return false
	}
	for pool, n := range b.queuedByPool {
		if n > 0 && workerEligibleForJob(workerPool, nil, "", Ticket{RequiredPool: pool}) {
			return true
		}
	}
	return false
}

// Close stops background timers and wakes all waiting workers cleanly.
func (b *Broker) Close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return
	}
	b.closed = true
	if b.reaperTimer != nil {
		b.reaperTimer.Stop()
		b.reaperTimer = nil
		b.reaperArmedFor = time.Time{}
	}
	if b.graceTimer != nil {
		b.graceTimer.Stop()
		b.graceTimer = nil
	}
	for w := range b.waiters {
		delete(b.waiters, w)
		select {
		case w.ch <- struct{}{}:
		default:
		}
	}
}

func teamKeyFor(t Ticket) string {
	if t.TeamID != "" {
		return t.TeamID
	}
	return "_anon"
}

func buildEligiblePoolSet(pools []string) map[string]struct{} {
	if len(pools) == 0 {
		return nil
	}
	out := make(map[string]struct{}, len(pools))
	for _, p := range pools {
		switch p {
		case "reference", "official", "ide", "emergency", "any":
			out[p] = struct{}{}
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func workerEligibleForJob(workerPool string, eligiblePools map[string]struct{}, workerScopedContest string, t Ticket) bool {
	if workerScopedContest != "" && t.ContestID != workerScopedContest {
		return false
	}
	if len(eligiblePools) > 0 {
		_, ok := eligiblePools[t.RequiredPool]
		return ok
	}
	// Fallback matching apps/arena/src/lib/icpc-worker-policy.ts eligibleJobPoolsForWorker (with official/ref online).
	switch workerPool {
	case "reference":
		return t.RequiredPool == "reference" || t.RequiredPool == "official" || t.RequiredPool == "ide" || t.RequiredPool == "emergency" || t.RequiredPool == "any"
	case "official":
		return t.RequiredPool == "official" || t.RequiredPool == "ide" || t.RequiredPool == "emergency" || t.RequiredPool == "any"
	case "ide":
		return t.RequiredPool == "ide" || t.RequiredPool == "any"
	case "emergency":
		return t.RequiredPool == "emergency" || t.RequiredPool == "ide" || t.RequiredPool == "any"
	default:
		return false
	}
}

func (b *Broker) recordWorkerSeenLocked(workerID string, now time.Time) {
	b.recentWorkers[workerID] = now
	if len(b.recentWorkers) > 256 {
		cutoff := now.Add(-2 * time.Minute)
		for id, seen := range b.recentWorkers {
			if seen.Before(cutoff) {
				delete(b.recentWorkers, id)
			}
		}
		for len(b.recentWorkers) > 256 {
			for id := range b.recentWorkers {
				if id != workerID {
					delete(b.recentWorkers, id)
					break
				}
			}
		}
	}
}

// Enqueue adds a live submission/job ticket (idempotent by JobID).
// If recovered==true and the broker is still inside its startup grace window, the ticket is
// held in pendingReconcile until the grace period expires so running workers can heartbeat and
// adopt their in-flight jobs without duplicate execution.
func (b *Broker) Enqueue(t Ticket, recovered bool) (bool, error) {
	now := b.cfg.Now()
	if err := t.Validate(now.UnixMilli()); err != nil {
		return false, err
	}

	b.mu.Lock()
	defer b.mu.Unlock()

	if _, exists := b.jobs[t.JobID]; exists {
		return false, nil
	}
	if len(b.jobs) >= b.cfg.MaxQueueSize {
		return false, ErrQueueFull
	}

	inGrace := !b.graceDone && now.Before(b.graceUntil)
	if recovered && inGrace {
		entry := &jobEntry{
			ticket:  t,
			state:   statePendingReconcile,
			heapIdx: -1,
		}
		b.jobs[t.JobID] = entry
		b.reconcileIDs = append(b.reconcileIDs, t.JobID)
		b.totalEnqueued++
		return true, nil
	}

	entry := &jobEntry{
		ticket:  t,
		state:   stateQueued,
		heapIdx: -1,
	}
	b.jobs[t.JobID] = entry
	b.addQueuedLocked(t)
	b.totalEnqueued++
	b.wakeMatchingWaitersLocked(t)
	return true, nil
}

// ReleaseGraceWindow transitions any unclaimed recovered tickets into the active dispatch lanes
// once the startup reconciliation grace window has elapsed.
func (b *Broker) ReleaseGraceWindow() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.graceDone {
		return 0
	}
	b.graceDone = true
	if b.graceTimer != nil {
		b.graceTimer.Stop()
		b.graceTimer = nil
	}
	released := 0
	for _, id := range b.reconcileIDs {
		entry, ok := b.jobs[id]
		if !ok || entry.state != statePendingReconcile {
			continue
		}
		entry.state = stateQueued
		b.addQueuedLocked(entry.ticket)
		b.wakeMatchingWaitersLocked(entry.ticket)
		released++
	}
	b.reconcileIDs = nil
	return released
}

// Claim leases up to MaxJobs (default 1, max 4) eligible tickets using P0..P3 priority,
// DRR per-team fairness, and HRW warm-worker preference with zero-stall work stealing.
// Blocks up to WaitMs (capped at 25s) and wakes in <1ms when a matching ticket arrives.
func (b *Broker) Claim(ctx context.Context, req ClaimRequest) ([]ClaimedTicket, error) {
	if req.WorkerID == "" || len(req.WorkerID) > 64 {
		return nil, ErrInvalidWorkerReq
	}
	switch req.Pool {
	case "reference", "official", "ide", "emergency":
	default:
		return nil, ErrInvalidWorkerReq
	}
	maxJobs := req.MaxJobs
	if maxJobs <= 0 {
		maxJobs = 1
	}
	if maxJobs > 4 {
		maxJobs = 4
	}
	waitMs := req.WaitMs
	if waitMs < 0 {
		waitMs = 0
	}
	if waitMs > 25_000 {
		waitMs = 25_000
	}

	eligiblePools := buildEligiblePoolSet(req.EligiblePools)
	const maxWarmProblems = 64
	warmLimit := len(req.WarmProblems)
	if warmLimit > maxWarmProblems {
		warmLimit = maxWarmProblems
	}
	warmSet := make(map[string]struct{}, warmLimit)
	for _, h := range req.WarmProblems[:warmLimit] {
		if len(h) == 64 {
			warmSet[h] = struct{}{}
		}
	}

	var deadline time.Time
	if waitMs > 0 {
		deadline = time.Now().Add(time.Duration(waitMs) * time.Millisecond)
	}

	for {
		claimed, shouldRefill := b.tryClaimLocked(req, eligiblePools, warmSet, maxJobs)
		if shouldRefill && b.cfg.OnRefillNeeded != nil {
			go b.cfg.OnRefillNeeded()
		}
		if len(claimed) > 0 || waitMs == 0 {
			return claimed, nil
		}

		remaining := time.Until(deadline)
		if remaining <= 0 {
			return nil, nil
		}

		w := &waiter{
			workerID:        req.WorkerID,
			pool:            req.Pool,
			eligiblePools:   eligiblePools,
			scopedContestID: req.ScopedContestID,
			warmSet:         warmSet,
			ch:              make(chan struct{}, 1),
		}
		b.mu.Lock()
		if b.closed {
			b.mu.Unlock()
			return nil, nil
		}
		// Double-check under lock before parking so a concurrent Enqueue never misses a wake.
		if b.hasEligibleQueuedLocked(req.Pool, eligiblePools, req.ScopedContestID) {
			b.mu.Unlock()
			continue
		}
		b.waiters[w] = struct{}{}
		b.mu.Unlock()

		timer := time.NewTimer(remaining)
		select {
		case <-ctx.Done():
			timer.Stop()
			b.removeWaiter(w)
			return nil, ctx.Err()
		case <-w.ch:
			timer.Stop()
			b.removeWaiter(w)
		case <-timer.C:
			b.removeWaiter(w)
			return nil, nil
		}
	}
}

func (b *Broker) removeWaiter(w *waiter) {
	b.mu.Lock()
	delete(b.waiters, w)
	b.mu.Unlock()
}

func (b *Broker) tryClaimLocked(
	req ClaimRequest,
	eligiblePools map[string]struct{},
	warmSet map[string]struct{},
	maxJobs int,
) ([]ClaimedTicket, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()

	now := b.cfg.Now()
	b.reapExpiredLocked(now)
	b.recordWorkerSeenLocked(req.WorkerID, now)

	var claimed []ClaimedTicket
	if b.hasPoolQueuedLocked(req.Pool, eligiblePools) {
		// Build active worker ID list for HRW preference scoring only when eligible work exists.
		activeWorkerIDs := make([]string, 0, len(b.recentWorkers))
		cutoff := now.Add(-60 * time.Second)
		for id, seen := range b.recentWorkers {
			if !seen.Before(cutoff) {
				activeWorkerIDs = append(activeWorkerIDs, id)
			}
		}

		for len(claimed) < maxJobs {
			entry := b.pickNextJobLocked(req.WorkerID, req.Pool, eligiblePools, req.ScopedContestID, warmSet, activeWorkerIDs)
			if entry == nil {
				break
			}
			entry.state = stateRunning
			entry.workerID = req.WorkerID
			entry.ticket.AttemptEpoch++
			entry.stage = "downloading"
			entry.progressIndex = 0
			entry.leaseExpiresAt = now.Add(b.cfg.LeaseTTL)
			entry.hardDeadlineAt = now.Add(b.cfg.HardDeadline)
			heap.Push(&b.leases, entry)
			b.totalClaimed++
			b.armReaperLocked(now)

			claimed = append(claimed, ClaimedTicket{
				Ticket:           entry.ticket,
				LeaseTTLMs:       int(b.cfg.LeaseTTL.Milliseconds()),
				LeaseExpiresAtMs: entry.leaseExpiresAt.UnixMilli(),
				HardDeadlineAtMs: entry.hardDeadlineAt.UnixMilli(),
				QueuedDepthAfter: b.queuedCount,
			})
		}
	}

	shouldRefill := false
	if b.cfg.OnRefillNeeded != nil &&
		b.graceDone &&
		!b.refillScheduled &&
		!now.Before(b.nextRefillAllowed) &&
		b.queuedCount < b.cfg.RefillLowWater {
		b.refillScheduled = true
		shouldRefill = true
	}
	return claimed, shouldRefill
}

// MarkRefillComplete resets the refill debounce flag, applies backoff when Arena had no
// pending jobs (preventing idle polling storms), and bumps totalRefills when tickets loaded.
func (b *Broker) MarkRefillComplete(loaded int) {
	b.mu.Lock()
	b.refillScheduled = false
	now := b.cfg.Now()
	if loaded > 0 {
		b.totalRefills++
		b.nextRefillAllowed = now.Add(1 * time.Second)
	} else {
		b.nextRefillAllowed = now.Add(15 * time.Second)
	}
	b.mu.Unlock()
}

// pickNextJobLocked selects the best eligible job across P0..P3 using starvation-free DRR
// per-team fairness (teams can lead the least-served team by at most 1 via warm/HRW affinity)
// and 3-tier routing: Pass 0 = locally warm manifest, Pass 1 = HRW-preferred worker (memoized
// per manifest), Pass 2 = zero-stall work stealing so idle workers never sit waiting.
func (b *Broker) pickNextJobLocked(
	workerID, workerPool string,
	eligiblePools map[string]struct{},
	scopedContest string,
	warmSet map[string]struct{},
	activeWorkerIDs []string,
) *jobEntry {
	const maxAffinityScanPerBucket = 16
	var hrwMemo map[string]string

	for prio := 0; prio < 4; prio++ {
		lane := b.lanes[prio]
		nTeams := len(lane.order)
		if nTeams == 0 {
			continue
		}
		// Compute minServed only across buckets that have at least one job eligible for this worker,
		// so ineligible reference-only jobs at served==0 never disable warm/HRW routing for official workers.
		minServed := -1
		for _, teamKey := range lane.order {
			bucket := lane.buckets[teamKey]
			if bucket == nil || len(bucket.jobIDs) == 0 {
				continue
			}
			if minServed >= 0 && bucket.served >= minServed {
				continue
			}
			hasEligible := false
			for _, jid := range bucket.jobIDs {
				if e := b.jobs[jid]; e != nil && e.state == stateQueued && workerEligibleForJob(workerPool, eligiblePools, scopedContest, e.ticket) {
					hasEligible = true
					break
				}
			}
			if !hasEligible {
				continue
			}
			minServed = bucket.served
			if minServed == 0 {
				break
			}
		}
		if minServed < 0 {
			continue
		}

		for pass := 0; pass < 3; pass++ {
			if pass == 0 && len(warmSet) == 0 {
				continue
			}
			if pass == 1 && len(activeWorkerIDs) <= 1 {
				continue
			}
			for step := 0; step < nTeams; step++ {
				idx := (lane.cursor + step) % nTeams
				teamKey := lane.order[idx]
				bucket := lane.buckets[teamKey]
				if bucket == nil || len(bucket.jobIDs) == 0 {
					continue
				}
				// Prevent warm/HRW affinity from starving less-served teams in the same priority lane.
				if (pass == 0 || pass == 1) && bucket.served > minServed {
					continue
				}
				scanLimit := len(bucket.jobIDs)
				if (pass == 0 || pass == 1) && scanLimit > maxAffinityScanPerBucket {
					scanLimit = maxAffinityScanPerBucket
				}
				for _, jobID := range bucket.jobIDs[:scanLimit] {
					entry := b.jobs[jobID]
					if entry == nil || entry.state != stateQueued {
						continue
					}
					if !workerEligibleForJob(workerPool, eligiblePools, scopedContest, entry.ticket) {
						continue
					}
					if pass == 0 {
						if entry.ticket.ManifestSha256 == "" {
							continue
						}
						if _, isWarm := warmSet[entry.ticket.ManifestSha256]; !isWarm {
							continue
						}
					} else if pass == 1 {
						sha := entry.ticket.ManifestSha256
						if sha == "" {
							continue
						}
						if hrwMemo == nil {
							hrwMemo = make(map[string]string, 8)
						}
						pref, cached := hrwMemo[sha]
						if !cached {
							pref = PickHRWPreferred(sha, activeWorkerIDs)
							hrwMemo[sha] = pref
						}
						if pref != workerID {
							continue
						}
					}
					bucket.served++
					bucketRemoved := b.removeQueuedLocked(entry.ticket)
					if len(lane.order) > 0 {
						if bucketRemoved {
							lane.cursor = idx % len(lane.order)
						} else {
							lane.cursor = (idx + 1) % len(lane.order)
						}
					} else {
						lane.cursor = 0
					}
					return entry
				}
			}
		}
	}
	return nil
}

func (b *Broker) hasEligibleQueuedLocked(workerPool string, eligiblePools map[string]struct{}, scopedContest string) bool {
	if !b.hasPoolQueuedLocked(workerPool, eligiblePools) {
		return false
	}
	if scopedContest == "" {
		return true
	}
	for prio := 0; prio < 4; prio++ {
		for _, bucket := range b.lanes[prio].buckets {
			for _, id := range bucket.jobIDs {
				if e := b.jobs[id]; e != nil && e.state == stateQueued && workerEligibleForJob(workerPool, eligiblePools, scopedContest, e.ticket) {
					return true
				}
			}
		}
	}
	return false
}

// Heartbeat renews an active lease (O(log N) heap fix) or, during the startup reconciliation
// grace window, adopts an already-running worker's job so restart recovery never double-judges.
func (b *Broker) Heartbeat(req HeartbeatRequest) (time.Time, error) {
	if req.JobID == "" || len(req.JobID) > 64 || req.WorkerID == "" || len(req.WorkerID) > 64 || req.AttemptEpoch < 1 {
		return time.Time{}, ErrInvalidWorkerReq
	}
	now := b.cfg.Now()

	b.mu.Lock()
	defer b.mu.Unlock()

	b.recordWorkerSeenLocked(req.WorkerID, now)
	b.reapExpiredLocked(now)

	entry, ok := b.jobs[req.JobID]
	inGrace := !b.graceDone && now.Before(b.graceUntil)

	// Startup reconciliation adoption: accept heartbeat from already-running worker during grace window.
	if inGrace {
		if !ok {
			if len(b.jobs) >= b.cfg.MaxQueueSize {
				return time.Time{}, ErrQueueFull
			}
			adopted := Ticket{
				JobID:        req.JobID,
				Kind:         "submission",
				ContestID:    req.ContestID,
				Priority:     req.Priority,
				RequiredPool: req.RequiredPool,
				AttemptEpoch: req.AttemptEpoch,
				EnqueuedAtMs: now.UnixMilli(),
			}
			if err := adopted.Validate(now.UnixMilli()); err != nil {
				return time.Time{}, err
			}
			entry = &jobEntry{
				ticket:         adopted,
				state:          stateRunning,
				workerID:       req.WorkerID,
				stage:          req.Stage,
				progressIndex:  req.ProgressIndex,
				totalCases:     req.TotalCases,
				leaseExpiresAt: now.Add(b.cfg.LeaseTTL),
				hardDeadlineAt: now.Add(b.cfg.HardDeadline),
				heapIdx:        -1,
			}
			b.jobs[adopted.JobID] = entry
			heap.Push(&b.leases, entry)
			b.totalAdopted++
			b.armReaperLocked(now)
			return entry.leaseExpiresAt, nil
		}
		if entry.state == statePendingReconcile {
			if req.AttemptEpoch < entry.ticket.AttemptEpoch {
				return time.Time{}, ErrStaleEpoch
			}
			entry.state = stateRunning
			entry.workerID = req.WorkerID
			entry.ticket.AttemptEpoch = req.AttemptEpoch
			entry.stage = req.Stage
			entry.progressIndex = req.ProgressIndex
			entry.totalCases = req.TotalCases
			entry.leaseExpiresAt = now.Add(b.cfg.LeaseTTL)
			entry.hardDeadlineAt = now.Add(b.cfg.HardDeadline)
			heap.Push(&b.leases, entry)
			b.totalAdopted++
			b.armReaperLocked(now)
			return entry.leaseExpiresAt, nil
		}
	}

	// Strictly fence by workerID and monotonic AttemptEpoch (same-worker higher epoch syncs from Postgres authority).
	if !ok || entry.state != stateRunning || entry.workerID != req.WorkerID || req.AttemptEpoch < entry.ticket.AttemptEpoch {
		return time.Time{}, ErrStaleEpoch
	}
	if req.AttemptEpoch > entry.ticket.AttemptEpoch {
		entry.ticket.AttemptEpoch = req.AttemptEpoch
	}
	if !now.Before(entry.hardDeadlineAt) {
		b.requeueOrPoisonLocked(entry, now)
		return time.Time{}, ErrStaleEpoch
	}

	nextExp := now.Add(b.cfg.LeaseTTL)
	if nextExp.After(entry.hardDeadlineAt) {
		nextExp = entry.hardDeadlineAt
	}
	entry.stage = req.Stage
	entry.progressIndex = req.ProgressIndex
	if req.TotalCases > 0 {
		entry.totalCases = req.TotalCases
	}
	entry.leaseExpiresAt = nextExp
	if entry.heapIdx >= 0 {
		heap.Fix(&b.leases, entry.heapIdx)
	}
	b.armReaperLocked(now)
	return entry.leaseExpiresAt, nil
}

// Ack permanently removes a finished or verified-terminal job from coordinator memory.
// Fenced requests (AttemptEpoch > 0 or WorkerID != "") are strictly rejected unless the
// entry is currently stateRunning for that exact worker and monotonic epoch.
func (b *Broker) Ack(req AckRequest) bool {
	if req.JobID == "" {
		return false
	}
	b.mu.Lock()
	defer b.mu.Unlock()

	entry, ok := b.jobs[req.JobID]
	if !ok {
		return false
	}
	fenced := req.AttemptEpoch > 0 || req.WorkerID != ""
	if fenced {
		if entry.state != stateRunning {
			return false
		}
		if req.AttemptEpoch > 0 && req.AttemptEpoch < entry.ticket.AttemptEpoch {
			return false
		}
		if req.WorkerID != "" && entry.workerID != req.WorkerID {
			return false
		}
	}
	b.deleteEntryLocked(entry)
	b.totalAcked++
	return true
}

// Nack releases a running job back into the queue (optionally escalating requiredPool, e.g. to reference).
// When req.Release is true, the lease is returned cleanly without incrementing failureCount (for benign CAS/saturation rollbacks).
func (b *Broker) Nack(req NackRequest) (requeued bool, poisonPill bool, err error) {
	if req.JobID == "" || req.WorkerID == "" || req.AttemptEpoch < 1 {
		return false, false, ErrInvalidWorkerReq
	}
	now := b.cfg.Now()

	b.mu.Lock()
	defer b.mu.Unlock()

	entry, ok := b.jobs[req.JobID]
	if !ok || entry.state != stateRunning || entry.workerID != req.WorkerID || req.AttemptEpoch < entry.ticket.AttemptEpoch {
		return false, false, ErrStaleEpoch
	}
	if req.AttemptEpoch > entry.ticket.AttemptEpoch {
		entry.ticket.AttemptEpoch = req.AttemptEpoch
	}
	if req.RequeuePool != "" {
		switch req.RequeuePool {
		case "reference", "official", "ide", "emergency", "any":
			entry.ticket.RequiredPool = req.RequeuePool
		}
	}
	if req.Release {
		b.releaseToQueueLocked(entry)
		b.armReaperLocked(now)
		return true, false, nil
	}
	isPoison := b.requeueOrPoisonLocked(entry, now)
	b.armReaperLocked(now)
	return !isPoison, isPoison, nil
}

// ReapExpired expires any overdue leases immediately (also driven automatically by exact timer).
func (b *Broker) ReapExpired() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.reapExpiredLocked(b.cfg.Now())
}

func (b *Broker) reapExpiredLocked(now time.Time) int {
	reaped := 0
	for len(b.leases) > 0 {
		earliest := b.leases[0]
		if now.Before(earliest.leaseExpiresAt) {
			break
		}
		b.requeueOrPoisonLocked(earliest, now)
		b.totalReaped++
		reaped++
	}
	b.armReaperLocked(now)
	return reaped
}

func (b *Broker) releaseToQueueLocked(entry *jobEntry) {
	if entry.heapIdx >= 0 && entry.heapIdx < len(b.leases) {
		heap.Remove(&b.leases, entry.heapIdx)
	}
	entry.workerID = ""
	entry.stage = "queued"
	entry.progressIndex = 0
	entry.state = stateQueued
	b.addQueuedLocked(entry.ticket)
	b.wakeMatchingWaitersLocked(entry.ticket)
}

func (b *Broker) requeueOrPoisonLocked(entry *jobEntry, _ time.Time) bool {
	if entry.heapIdx >= 0 && entry.heapIdx < len(b.leases) {
		heap.Remove(&b.leases, entry.heapIdx)
	}
	entry.workerID = ""
	entry.stage = "queued"
	entry.progressIndex = 0
	entry.failureCount++
	if entry.failureCount >= b.cfg.MaxFailures {
		delete(b.jobs, entry.ticket.JobID)
		b.totalPoisonPills++
		return true
	}
	entry.state = stateQueued
	b.addQueuedLocked(entry.ticket)
	b.wakeMatchingWaitersLocked(entry.ticket)
	return false
}

func (b *Broker) deleteEntryLocked(entry *jobEntry) {
	if entry.state == stateQueued {
		b.removeQueuedLocked(entry.ticket)
	}
	if entry.heapIdx >= 0 && entry.heapIdx < len(b.leases) {
		heap.Remove(&b.leases, entry.heapIdx)
	}
	delete(b.jobs, entry.ticket.JobID)
}

func (b *Broker) armReaperLocked(now time.Time) {
	if b.closed {
		return
	}
	if len(b.leases) == 0 {
		if b.reaperTimer != nil {
			b.reaperTimer.Stop()
			b.reaperTimer = nil
		}
		b.reaperArmedFor = time.Time{}
		return
	}
	earliestExp := b.leases[0].leaseExpiresAt
	if b.reaperTimer != nil && earliestExp.Equal(b.reaperArmedFor) {
		return
	}
	wait := earliestExp.Sub(now)
	if wait < 10*time.Millisecond {
		wait = 10 * time.Millisecond
	}
	if b.reaperTimer != nil {
		b.reaperTimer.Stop()
	}
	b.reaperArmedFor = earliestExp
	b.reaperTimer = time.AfterFunc(wait, func() {
		b.ReapExpired()
	})
}

func (b *Broker) wakeMatchingWaitersLocked(t Ticket) {
	// Prefer a warm waiter first; remove best from b.waiters immediately so bursts wake N distinct workers.
	var best *waiter
	var bestScore uint64
	for w := range b.waiters {
		if !workerEligibleForJob(w.pool, w.eligiblePools, w.scopedContestID, t) {
			continue
		}
		score := uint64(1)
		if t.ManifestSha256 != "" {
			if _, ok := w.warmSet[t.ManifestSha256]; ok {
				score = 1<<63 | HRWScore(w.workerID, t.ManifestSha256)
			} else {
				score = HRWScore(w.workerID, t.ManifestSha256)
			}
		}
		if best == nil || score > bestScore {
			best = w
			bestScore = score
		}
	}
	if best != nil {
		delete(b.waiters, best)
		select {
		case best.ch <- struct{}{}:
		default:
		}
	}
}

// Stats returns a point-in-time snapshot of broker counters and grace-window state.
func (b *Broker) Stats() Stats {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.cfg.Now()
	inGrace := !b.graceDone && now.Before(b.graceUntil)
	var rem int64
	if inGrace {
		rem = b.graceUntil.Sub(now).Milliseconds()
		if rem < 0 {
			rem = 0
		}
	}
	pendingRec := 0
	for _, id := range b.reconcileIDs {
		if e := b.jobs[id]; e != nil && e.state == statePendingReconcile {
			pendingRec++
		}
	}
	return Stats{
		Queued:           b.queuedCount,
		PendingReconcile: pendingRec,
		Running:          len(b.leases),
		ActiveWaiters:    len(b.waiters),
		MaxQueueSize:     b.cfg.MaxQueueSize,
		InGraceWindow:    inGrace,
		GraceRemainingMs: rem,
		TotalEnqueued:    b.totalEnqueued,
		TotalClaimed:     b.totalClaimed,
		TotalAcked:       b.totalAcked,
		TotalAdopted:     b.totalAdopted,
		TotalReaped:      b.totalReaped,
		TotalPoisonPills: b.totalPoisonPills,
		TotalRefills:     b.totalRefills,
	}
}

package coordinator

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestPriorityAndDRRPerTeamFairness(t *testing.T) {
	b := NewBroker(Config{GraceWindow: 0})
	defer b.Close()

	// Team A spams 4 P0 jobs, Team B submits 2 P0 jobs, plus 1 P1 rejudge job.
	for i := 1; i <= 4; i++ {
		_, err := b.Enqueue(Ticket{JobID: fmt.Sprintf("a-%d", i), TeamID: "team-a", Priority: 0, RequiredPool: "official"}, false)
		if err != nil {
			t.Fatalf("enqueue a-%d: %v", i, err)
		}
	}
	for i := 1; i <= 2; i++ {
		_, err := b.Enqueue(Ticket{JobID: fmt.Sprintf("b-%d", i), TeamID: "team-b", Priority: 0, RequiredPool: "official"}, false)
		if err != nil {
			t.Fatalf("enqueue b-%d: %v", i, err)
		}
	}
	_, _ = b.Enqueue(Ticket{JobID: "p1-rejudge", TeamID: "team-c", Priority: 1, RequiredPool: "official"}, false)

	var order []string
	for i := 0; i < 7; i++ {
		got, err := b.Claim(context.Background(), ClaimRequest{WorkerID: "w1", Pool: "official", MaxJobs: 1})
		if err != nil || len(got) != 1 {
			t.Fatalf("claim %d: got=%v err=%v", i, got, err)
		}
		order = append(order, got[0].JobID)
	}

	// DRR alternates team-a and team-b on P0 before touching P1!
	if order[0] != "a-1" || order[1] != "b-1" || order[2] != "a-2" || order[3] != "b-2" {
		t.Fatalf("expected interleaved DRR fairness for teams a & b, got %v", order)
	}
	if order[6] != "p1-rejudge" {
		t.Fatalf("expected P1 rejudge strictly after all P0 jobs, got %v", order)
	}
}

func TestHRWWarmAffinityAndWorkStealing(t *testing.T) {
	b := NewBroker(Config{GraceWindow: 0})
	defer b.Close()

	hWarm := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	hCold := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

	_, _ = b.Enqueue(Ticket{JobID: "cold-1", TeamID: "t1", Priority: 0, RequiredPool: "official", ManifestSha256: hCold}, false)
	_, _ = b.Enqueue(Ticket{JobID: "warm-1", TeamID: "t2", Priority: 0, RequiredPool: "official", ManifestSha256: hWarm}, false)

	// Worker with hWarm cached gets warm-1 first.
	got1, err := b.Claim(context.Background(), ClaimRequest{
		WorkerID:     "w-warm",
		Pool:         "official",
		WarmProblems: []string{hWarm},
		MaxJobs:      1,
	})
	if err != nil || len(got1) != 1 || got1[0].JobID != "warm-1" {
		t.Fatalf("expected warm affinity hit warm-1, got %+v err=%v", got1, err)
	}

	// Same worker still steals cold-1 immediately so it never idles.
	got2, err := b.Claim(context.Background(), ClaimRequest{
		WorkerID:     "w-warm",
		Pool:         "official",
		WarmProblems: []string{hWarm},
		MaxJobs:      1,
	})
	if err != nil || len(got2) != 1 || got2[0].JobID != "cold-1" {
		t.Fatalf("expected zero-stall work stealing of cold-1, got %+v err=%v", got2, err)
	}
}

func TestInstantLongPollWakeup(t *testing.T) {
	b := NewBroker(Config{GraceWindow: 0})
	defer b.Close()

	type res struct {
		tickets []ClaimedTicket
		elapsed time.Duration
		err     error
	}
	ch := make(chan res, 1)
	go func() {
		start := time.Now()
		got, err := b.Claim(context.Background(), ClaimRequest{
			WorkerID: "w-fast",
			Pool:     "official",
			WaitMs:   3000,
			MaxJobs:  1,
		})
		ch <- res{tickets: got, elapsed: time.Since(start), err: err}
	}()

	time.Sleep(25 * time.Millisecond)
	enqStart := time.Now()
	_, err := b.Enqueue(Ticket{JobID: "instant-1", Priority: 0, RequiredPool: "official"}, false)
	if err != nil {
		t.Fatalf("enqueue: %v", err)
	}

	r := <-ch
	if r.err != nil || len(r.tickets) != 1 || r.tickets[0].JobID != "instant-1" {
		t.Fatalf("expected instant wakeup for instant-1, got %+v", r)
	}
	if time.Since(enqStart) > 250*time.Millisecond {
		t.Fatalf("dispatch took too long after enqueue: %v", time.Since(enqStart))
	}
}

func TestLeaseExpirationFencingAndPoisonPill(t *testing.T) {
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	clock := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		mu.Lock()
		now = now.Add(d)
		mu.Unlock()
	}

	b := NewBroker(Config{
		GraceWindow: 0,
		LeaseTTL:    10 * time.Second,
		MaxFailures: 2,
		Now:         clock,
	})
	defer b.Close()

	_, _ = b.Enqueue(Ticket{JobID: "j-lease", Priority: 0, RequiredPool: "official"}, false)
	c1, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w1", Pool: "official"})
	if len(c1) != 1 || c1[0].AttemptEpoch != 1 {
		t.Fatalf("expected epoch 1 claim, got %+v", c1)
	}

	// Heartbeat extends lease cleanly.
	advance(6 * time.Second)
	if _, err := b.Heartbeat(HeartbeatRequest{JobID: "j-lease", WorkerID: "w1", AttemptEpoch: 1, Stage: "running", ProgressIndex: 5}); err != nil {
		t.Fatalf("expected valid heartbeat, got %v", err)
	}

	// Stale worker/epoch is fenced.
	if _, err := b.Heartbeat(HeartbeatRequest{JobID: "j-lease", WorkerID: "w2", AttemptEpoch: 1, Stage: "running"}); err != ErrStaleEpoch {
		t.Fatalf("expected ErrStaleEpoch for wrong worker, got %v", err)
	}

	// Expire lease -> re-queued for attempt 2.
	advance(15 * time.Second)
	if reaped := b.ReapExpired(); reaped != 1 {
		t.Fatalf("expected 1 reaped lease, got %d", reaped)
	}

	c2, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w2", Pool: "official"})
	if len(c2) != 1 || c2[0].AttemptEpoch != 2 {
		t.Fatalf("expected epoch 2 reassignment, got %+v", c2)
	}

	// Second failure hits MaxFailures=2 -> poison pill dropped cleanly.
	requeued, poison, err := b.Nack(NackRequest{JobID: "j-lease", WorkerID: "w2", AttemptEpoch: 2, Reason: "crash"})
	if err != nil || requeued || !poison {
		t.Fatalf("expected poison pill on 2nd failure, got requeued=%v poison=%v err=%v", requeued, poison, err)
	}
	if st := b.Stats(); st.Queued != 0 || st.Running != 0 || st.TotalPoisonPills != 1 {
		t.Fatalf("unexpected stats after poison pill: %+v", st)
	}
}

func TestStartupReconciliationGracePreventsDuplicateJudging(t *testing.T) {
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	clock := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}

	b := NewBroker(Config{
		GraceWindow: 8 * time.Second,
		LeaseTTL:    20 * time.Second,
		Now:         clock,
	})
	defer b.Close()

	// Two jobs recovered from Postgres during startup grace window.
	_, _ = b.Enqueue(Ticket{JobID: "in-flight-job", Priority: 0, RequiredPool: "official"}, true)
	_, _ = b.Enqueue(Ticket{JobID: "orphaned-job", Priority: 0, RequiredPool: "official"}, true)

	// Neither should be dispatched while still in grace window!
	claimedDuringGrace, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w-new", Pool: "official", WaitMs: 0})
	if len(claimedDuringGrace) != 0 {
		t.Fatalf("expected 0 claims of recovered jobs during grace window, got %+v", claimedDuringGrace)
	}

	// Already-running worker heartbeats in-flight-job -> adopted without duplicate dispatch!
	if _, err := b.Heartbeat(HeartbeatRequest{
		JobID:        "in-flight-job",
		WorkerID:     "w-existing",
		AttemptEpoch: 2,
		Stage:        "running",
	}); err != nil {
		t.Fatalf("expected grace adoption heartbeat to succeed, got %v", err)
	}

	// Grace window finishes -> only orphaned-job enters the dispatch queue!
	released := b.ReleaseGraceWindow()
	if released != 1 {
		t.Fatalf("expected only 1 unclaimed job released after grace, got %d", released)
	}

	claimedAfterGrace, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w-new", Pool: "official", MaxJobs: 4})
	if len(claimedAfterGrace) != 1 || claimedAfterGrace[0].JobID != "orphaned-job" {
		t.Fatalf("expected only orphaned-job dispatched after grace, got %+v", claimedAfterGrace)
	}
	if st := b.Stats(); st.TotalAdopted != 1 || st.Running != 2 {
		t.Fatalf("expected 1 adopted + 1 claimed = 2 running, got %+v", st)
	}
}

func TestHardMemoryCapAndSlidingWindowHTTPServer(t *testing.T) {
	var refillCalls atomic.Int32
	arenaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer top-secret" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.URL.Path != "/api/judge-workers/coordinator/pending" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		refillCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"tickets":[{"jobId":"rec-1","kind":"submission","contestId":"c1","priority":0,"requiredPool":"official"}]}`))
	}))
	defer arenaSrv.Close()

	b := NewBroker(Config{
		MaxQueueSize: 2,
		GraceWindow:  0,
	})
	defer b.Close()

	srv := NewServer(b, "top-secret", arenaSrv.URL)

	// Unauthenticated request rejected with 403.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/enqueue", bytes.NewBufferString(`{"jobId":"j1","priority":0,"requiredPool":"official"}`))
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without secret, got %d", rec.Code)
	}

	// Sliding-window recovery loads rec-1.
	loaded, err := srv.RefillFromArena(context.Background(), false)
	if err != nil || loaded != 1 || refillCalls.Load() != 1 {
		t.Fatalf("RefillFromArena: loaded=%d calls=%d err=%v", loaded, refillCalls.Load(), err)
	}

	// Authenticated enqueue hits MaxQueueSize=2 cap on 3rd item (HTTP 429).
	post := func(path string, body any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		r := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		r.Header.Set("Authorization", "Bearer top-secret")
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, r)
		return w
	}
	if w := post("/v1/enqueue", Ticket{JobID: "j2", Priority: 0, RequiredPool: "official"}); w.Code != http.StatusOK {
		t.Fatalf("expected 200 on j2, got %d", w.Code)
	}
	if w := post("/v1/enqueue", Ticket{JobID: "j3", Priority: 0, RequiredPool: "official"}); w.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when MaxQueueSize reached, got %d", w.Code)
	}

	// /healthz returns stats cleanly.
	hw := httptest.NewRecorder()
	srv.ServeHTTP(hw, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if hw.Code != http.StatusOK {
		t.Fatalf("expected 200 on /healthz, got %d", hw.Code)
	}
}

func TestHRWCrossLanguageParityWithTypeScript(t *testing.T) {
	// Golden values computed by apps/arena/src/lib/icpc-hrw.ts hrwScore().
	const manifest = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	if got := HRWScore("worker-1", manifest); got != 1343409129200801 {
		t.Fatalf("HRWScore(worker-1) mismatch with TypeScript: got %d, want 1343409129200801", got)
	}
	if got := HRWScore("worker-2", manifest); got != 6958600844718102 {
		t.Fatalf("HRWScore(worker-2) mismatch with TypeScript: got %d, want 6958600844718102", got)
	}
	if pref := PickHRWPreferred(manifest, []string{"worker-1", "worker-2"}); pref != "worker-2" {
		t.Fatalf("expected worker-2 HRW preferred, got %q", pref)
	}
}

func TestDRRAntiStarvationUnderWarmSpam(t *testing.T) {
	b := NewBroker(Config{GraceWindow: 0})
	defer b.Close()

	hWarm := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	hCold := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	// Team spammer enqueues 3 warm jobs; Team victim enqueues 1 cold job.
	for i := 1; i <= 3; i++ {
		_, _ = b.Enqueue(Ticket{JobID: fmt.Sprintf("spam-%d", i), TeamID: "spammer", Priority: 0, RequiredPool: "official", ManifestSha256: hWarm}, false)
	}
	_, _ = b.Enqueue(Ticket{JobID: "victim-1", TeamID: "victim", Priority: 0, RequiredPool: "official", ManifestSha256: hCold}, false)

	// 1st claim prefers warm spam-1; 2nd claim MUST serve victim-1 rather than starving victim!
	c1, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w1", Pool: "official", WarmProblems: []string{hWarm}})
	c2, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w1", Pool: "official", WarmProblems: []string{hWarm}})
	if len(c1) != 1 || c1[0].JobID != "spam-1" {
		t.Fatalf("expected warm first hit spam-1, got %+v", c1)
	}
	if len(c2) != 1 || c2[0].JobID != "victim-1" {
		t.Fatalf("expected victim-1 second (no warm starvation), got %+v", c2)
	}
}

func TestEligiblePoolsReleaseNackFencedAckAndGraceStaleEpoch(t *testing.T) {
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	b := NewBroker(Config{
		GraceWindow: 5 * time.Second,
		MaxFailures: 2,
		Now:         func() time.Time { return now },
	})
	defer b.Close()

	// Stale grace heartbeat (epoch 1 < recovered epoch 3) MUST be rejected with ErrStaleEpoch.
	_, _ = b.Enqueue(Ticket{JobID: "rec-high", Priority: 0, RequiredPool: "official", AttemptEpoch: 3}, true)
	if _, err := b.Heartbeat(HeartbeatRequest{JobID: "rec-high", WorkerID: "w-stale", AttemptEpoch: 1, Stage: "running"}); err != ErrStaleEpoch {
		t.Fatalf("expected ErrStaleEpoch for lower grace epoch, got %v", err)
	}
	b.ReleaseGraceWindow()

	// Explicit EligiblePools restricts worker strictly to Arena's computed pools.
	_, _ = b.Enqueue(Ticket{JobID: "emerg-1", Priority: 0, RequiredPool: "emergency"}, false)
	none, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w-ide", Pool: "ide", EligiblePools: []string{"ide", "any"}})
	if len(none) != 0 {
		t.Fatalf("expected ide worker with EligiblePools=[ide,any] not to claim emergency job, got %+v", none)
	}

	// Release=true Nack returns ticket without incrementing failureCount (even beyond MaxFailures=2).
	for i := 0; i < 4; i++ {
		c, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: "w-off", Pool: "official", EligiblePools: []string{"official", "emergency"}})
		if len(c) != 1 {
			t.Fatalf("iter %d: expected claim, got %+v", i, c)
		}
		requeued, poison, err := b.Nack(NackRequest{
			JobID:        c[0].JobID,
			WorkerID:     "w-off",
			AttemptEpoch: c[0].AttemptEpoch,
			Release:      true,
		})
		if err != nil || !requeued || poison {
			t.Fatalf("iter %d: expected clean release without poison pill, got requeued=%v poison=%v err=%v", i, requeued, poison, err)
		}
	}

	// Fenced Ack on a queued (non-running) job MUST be rejected so a late worker cannot delete a retry.
	if b.Ack(AckRequest{JobID: "emerg-1", WorkerID: "w-off", AttemptEpoch: 1}) {
		t.Fatalf("expected fenced Ack on queued job to be rejected")
	}
}

func TestBurstWakesMultipleDistinctWaiters(t *testing.T) {
	b := NewBroker(Config{GraceWindow: 0})
	defer b.Close()

	results := make(chan string, 2)
	for _, wid := range []string{"w-a", "w-b"} {
		go func(id string) {
			got, _ := b.Claim(context.Background(), ClaimRequest{WorkerID: id, Pool: "official", WaitMs: 2000})
			if len(got) == 1 {
				results <- id + ":" + got[0].JobID
			} else {
				results <- id + ":NONE"
			}
		}(wid)
	}
	time.Sleep(25 * time.Millisecond)

	start := time.Now()
	_, _ = b.Enqueue(Ticket{JobID: "burst-1", Priority: 0, RequiredPool: "official"}, false)
	_, _ = b.Enqueue(Ticket{JobID: "burst-2", Priority: 0, RequiredPool: "official"}, false)

	r1 := <-results
	r2 := <-results
	if time.Since(start) > 300*time.Millisecond {
		t.Fatalf("expected both waiters to wake immediately, took %v (%s, %s)", time.Since(start), r1, r2)
	}
	if r1 == "w-a:NONE" || r2 == "w-a:NONE" || r1 == "w-b:NONE" || r2 == "w-b:NONE" {
		t.Fatalf("expected both distinct waiters to claim jobs, got %s and %s", r1, r2)
	}
}

func TestKeysetPaginatedRefillAndRedirectRejection(t *testing.T) {
	var pageCalls atomic.Int32
	arenaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := pageCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("afterCreatedAtMs") != "" {
			t.Errorf("unexpected afterCreatedAtMs param; pagination must use monotonic (priority, id)")
		}
		if r.URL.Query().Get("afterId") == "" {
			// Identical timestamps (bulk insert within single Postgres tx) still paginate cleanly by ULID id.
			_, _ = w.Write([]byte(`{"ok":true,"tickets":[{"jobId":"01A001","kind":"submission","priority":0,"requiredPool":"reference","enqueuedAtMs":1000},{"jobId":"01A002","kind":"submission","priority":0,"requiredPool":"reference","enqueuedAtMs":1000}]}`))
			return
		}
		if r.URL.Query().Get("afterId") == "01A002" && n == 2 {
			_, _ = w.Write([]byte(`{"ok":true,"tickets":[{"jobId":"01A003","kind":"submission","priority":0,"requiredPool":"official","enqueuedAtMs":1000}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true,"tickets":[]}`))
	}))
	defer arenaSrv.Close()

	b := NewBroker(Config{GraceWindow: 0, RefillBatchSize: 2})
	defer b.Close()
	_, _ = b.Enqueue(Ticket{JobID: "01A001", Priority: 0, RequiredPool: "reference", EnqueuedAtMs: 1000}, false)
	_, _ = b.Enqueue(Ticket{JobID: "01A002", Priority: 0, RequiredPool: "reference", EnqueuedAtMs: 1000}, false)

	srv := NewServer(b, "top-secret-0123456789", arenaSrv.URL)
	loaded, err := srv.RefillFromArena(context.Background(), false)
	if err != nil || loaded != 1 || pageCalls.Load() != 2 {
		t.Fatalf("expected keyset pagination to advance past identical-timestamp page 1 and load 01A003, got loaded=%d calls=%d err=%v", loaded, pageCalls.Load(), err)
	}

	// Verify queueFull mid-page stops cursor at last actually-processed ticket rather than skipping unloaded items.
	fullSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("afterId") == "" {
			_, _ = w.Write([]byte(`{"ok":true,"tickets":[{"jobId":"01B001","kind":"submission","priority":0,"requiredPool":"official"},{"jobId":"01B002","kind":"submission","priority":0,"requiredPool":"official"}]}`))
			return
		}
		if r.URL.Query().Get("afterId") == "01B001" {
			_, _ = w.Write([]byte(`{"ok":true,"tickets":[{"jobId":"01B002","kind":"submission","priority":0,"requiredPool":"official"}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true,"tickets":[]}`))
	}))
	defer fullSrv.Close()
	bCap := NewBroker(Config{GraceWindow: 0, MaxQueueSize: 1, RefillBatchSize: 2})
	defer bCap.Close()
	srvCap := NewServer(bCap, "top-secret-0123456789", fullSrv.URL)
	if n, err := srvCap.RefillFromArena(context.Background(), false); err != nil || n != 1 {
		t.Fatalf("expected 1 loaded before queue full, got n=%d err=%v", n, err)
	}
	// Drain 01B001 -> next refill must resume from afterId=01B001 and load 01B002 (never skipped!).
	bCap.Ack(AckRequest{JobID: "01B001"})
	if n, err := srvCap.RefillFromArena(context.Background(), false); err != nil || n != 1 {
		t.Fatalf("expected queueFull cursor to resume and load 01B002, got n=%d err=%v", n, err)
	}

	// Verify 3xx redirect is never followed (protects Authorization Bearer secret).
	redirSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, arenaSrv.URL+"/api/judge-workers/coordinator/pending", http.StatusFound)
	}))
	defer redirSrv.Close()
	srvRedir := NewServer(b, "top-secret-0123456789", redirSrv.URL)
	if _, err := srvRedir.RefillFromArena(context.Background(), false); err == nil {
		t.Fatalf("expected 3xx redirect to be rejected without following")
	}

	// Verify ValidateArenaURL rejects non-http, credentials, and query strings.
	if _, err := ValidateArenaURL("http://user:pass@127.0.0.1:3000"); err == nil {
		t.Fatalf("expected credentials in arena URL to be rejected")
	}
	if _, err := ValidateArenaURL("ftp://127.0.0.1:3000"); err == nil {
		t.Fatalf("expected ftp scheme to be rejected")
	}
}

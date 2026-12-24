package runner

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
)

func TestJitterDurationWithinBounds(t *testing.T) {
	base := time.Second
	for i := 0; i < 64; i++ {
		d := JitterDuration(base, 0.30)
		if d < 700*time.Millisecond || d > 1300*time.Millisecond {
			t.Fatalf("jittered duration %s out of expected [700ms, 1300ms]", d)
		}
	}
}

func TestResultSpoolSaveFlushAndStaleDeletion(t *testing.T) {
	dir := t.TempDir()
	store, err := cas.Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}

	var failMode atomic.Bool
	failMode.Store(true)
	var postedCount atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/judge-workers/result" {
			http.NotFound(w, r)
			return
		}
		var req client.ResultRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		if failMode.Load() {
			http.Error(w, "arena restarting", http.StatusServiceUnavailable)
			return
		}
		if req.JobID == "job-stale" {
			http.Error(w, `{"ok":false,"error":"stale"}`, http.StatusConflict)
			return
		}
		postedCount.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "status": "committed"})
	}))
	defer srv.Close()

	cli, err := client.New([]string{srv.URL}, "pxl_wrk_testtoken")
	if err != nil {
		t.Fatalf("client.New: %v", err)
	}
	r := New(cli, store, nil, 1000, 2)

	// Save two completed verdicts while Arena is restarting (503).
	if err := r.spool.Save(client.ResultRequest{JobID: "job-ok", AttemptEpoch: 1, Verdict: "AC"}); err != nil {
		t.Fatalf("Save job-ok: %v", err)
	}
	if err := r.spool.Save(client.ResultRequest{JobID: "job-stale", AttemptEpoch: 1, Verdict: "WA"}); err != nil {
		t.Fatalf("Save job-stale: %v", err)
	}

	// Flush while down -> 0 flushed, both remain spooled on disk.
	if n := r.FlushSpool(context.Background()); n != 0 {
		t.Fatalf("expected 0 flushed during outage, got %d", n)
	}
	if len(r.spool.ListPending()) != 2 {
		t.Fatalf("expected 2 entries still spooled during outage")
	}

	// Arena recovers -> both flushed/cleaned (200 commits job-ok, 409 discards job-stale).
	failMode.Store(false)
	if n := r.FlushSpool(context.Background()); n != 2 {
		t.Fatalf("expected 2 flushed after recovery, got %d", n)
	}
	if postedCount.Load() != 1 {
		t.Fatalf("expected 1 committed result, got %d", postedCount.Load())
	}
	if remaining := r.spool.ListPending(); len(remaining) != 0 {
		t.Fatalf("expected empty spool after flush, got %d", len(remaining))
	}

	// Verify TTL expiration cleans old entries.
	sp, err := OpenResultSpool(filepath.Join(dir, "ttl-test"))
	if err != nil {
		t.Fatalf("OpenResultSpool: %v", err)
	}
	sp.ttl = time.Millisecond
	_ = sp.Save(client.ResultRequest{JobID: "job-old", AttemptEpoch: 1, Verdict: "TLE"})
	time.Sleep(15 * time.Millisecond)
	if len(sp.ListPending()) != 0 {
		t.Fatalf("expected expired spool entry to be pruned")
	}
}

func TestResultSpoolSkipsInFlightAndDropsPermanent4xx(t *testing.T) {
	dir := t.TempDir()
	store, err := cas.Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	var committed atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req client.ResultRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		if req.JobID == "job-bad-400" {
			http.Error(w, `{"ok":false,"error":"invalid payload"}`, http.StatusBadRequest)
			return
		}
		committed.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "status": "committed"})
	}))
	defer srv.Close()

	cli, err := client.New([]string{srv.URL}, "pxl_wrk_testtoken")
	if err != nil {
		t.Fatalf("client.New: %v", err)
	}
	r := New(cli, store, nil, 1000, 2)

	// Mark job-active in-flight -> ListPending must skip it.
	r.spool.MarkInFlight("job-active", 1)
	_ = r.spool.Save(client.ResultRequest{JobID: "job-active", AttemptEpoch: 1, Verdict: "AC"})
	_ = r.spool.Save(client.ResultRequest{JobID: "job-bad-400", AttemptEpoch: 1, Verdict: "WA"})
	_ = r.spool.Save(client.ResultRequest{JobID: "job-good-after-bad", AttemptEpoch: 1, Verdict: "AC"})

	if got := len(r.spool.ListPending()); got != 2 {
		t.Fatalf("expected ListPending to skip in-flight job and return 2, got %d", got)
	}
	// FlushSpool must drop job-bad-400 (HTTP 400) and proceed to commit job-good-after-bad without head-of-line blocking.
	if n := r.FlushSpool(context.Background()); n != 2 {
		t.Fatalf("expected 2 entries flushed/dropped, got %d", n)
	}
	if committed.Load() != 1 {
		t.Fatalf("expected job-good-after-bad to commit despite preceding 400, got %d", committed.Load())
	}
	r.spool.UnmarkInFlight("job-active", 1)
	if got := len(r.spool.ListPending()); got != 1 {
		t.Fatalf("expected job-active to reappear once unmarked, got %d", got)
	}
}

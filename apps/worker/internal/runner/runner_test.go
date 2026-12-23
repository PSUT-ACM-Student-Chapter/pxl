package runner

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sandbox"
)

func TestRunnerExecutesIdeJobEndToEnd(t *testing.T) {
	var mu sync.Mutex
	var gotResult client.ResultRequest

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/judge-workers/result" {
			var req client.ResultRequest
			_ = json.NewDecoder(r.Body).Decode(&req)
			mu.Lock()
			gotResult = req
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true,"status":"committed"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	store, err := cas.Open(t.TempDir(), 16*1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	eng, err := sandbox.NewEngine(store, "process", 2)
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}
	cli, err := client.New([]string{srv.URL}, "test-token")
	if err != nil {
		t.Fatalf("client.New: %v", err)
	}

	r := New(cli, store, eng, 1000, 2)
	r.Execute(context.Background(), &client.ClaimedJob{
		JobID:        "job-ide-1",
		Kind:         "ide_run",
		AttemptEpoch: 1,
		Payload: map[string]any{
			"language":      "python",
			"code":          "print(int(input()) * 2)",
			"timeLimitMs":   2000,
			"memoryLimitMb": 256,
			"inputs": []map[string]any{
				{"input": "21\n", "expected": "42\n"},
			},
		},
	})

	mu.Lock()
	defer mu.Unlock()
	if gotResult.JobID != "job-ide-1" || gotResult.Verdict != "OK" {
		t.Fatalf("unexpected result posted: %+v", gotResult)
	}
	if gotResult.IdeResult == nil || len(gotResult.IdeResult.Runs) != 1 || gotResult.IdeResult.Runs[0].Stdout != "42\n" {
		t.Fatalf("unexpected IDE runs: %+v", gotResult.IdeResult)
	}
}

func TestOrderCasesSmithRuleVsCanonical(t *testing.T) {
	r := New(nil, nil, nil, 1000, 2)
	r.killTracker.RecordOutcome("prob-1", "secret-3", true, 8)
	r.killTracker.RecordOutcome("prob-1", "secret-2", true, 900)

	cases := []flattenedCase{
		{Group: "secret", Ordinal: 1, Name: "secret-1"},
		{Group: "sample", Ordinal: 1, Name: "sample-1"},
		{Group: "secret", Ordinal: 2, Name: "secret-2"},
		{Group: "secret", Ordinal: 3, Name: "secret-3"},
	}

	fast := r.orderCasesForFailFast("prob-1", cases, false)
	wantFast := []string{"sample-1", "secret-3", "secret-2", "secret-1"}
	for i, w := range wantFast {
		if fast[i].Name != w {
			t.Fatalf("fast order[%d] = %s, want %s (full=%v)", i, fast[i].Name, w, fast)
		}
	}

	canon := r.orderCasesForFailFast("prob-1", cases, true)
	wantCanon := []string{"sample-1", "secret-1", "secret-2", "secret-3"}
	for i, w := range wantCanon {
		if canon[i].Name != w {
			t.Fatalf("canonical order[%d] = %s, want %s (full=%v)", i, canon[i].Name, w, canon)
		}
	}
}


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

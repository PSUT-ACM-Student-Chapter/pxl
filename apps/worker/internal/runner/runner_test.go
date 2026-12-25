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

func TestRunnerColdManifestPackWarmCacheAndCustomChecker(t *testing.T) {
	// Prepare CAS blobs for a multiple-answer problem ("print two integers summing to N") with a Python ICPC checker.
	sampleIn := []byte("10\n")
	sampleAns := []byte("5 5\n")
	secretIn := []byte("100\n")
	secretAns := []byte("50 50\n")
	pyChecker := []byte(`
import os, sys
n = int(open(sys.argv[1]).read().strip())
a, b = map(int, sys.stdin.read().split())
if a + b == n:
    with open(os.path.join(sys.argv[3], "judgemessage.txt"), "w") as f:
        f.write("ok sum")
    sys.exit(42)
with open(os.path.join(sys.argv[3], "judgemessage.txt"), "w") as f:
    f.write("bad sum")
sys.exit(43)
`)

	sampleInHash := cas.SHA256Hex(sampleIn)
	sampleAnsHash := cas.SHA256Hex(sampleAns)
	secretInHash := cas.SHA256Hex(secretIn)
	secretAnsHash := cas.SHA256Hex(secretAns)
	checkerHash := cas.SHA256Hex(pyChecker)

	sampleGroupJSON, _ := json.Marshal(TestcaseGroupNode{
		Cases: []TestcaseLeaf{{Ordinal: 1, Name: "s1", InHash: sampleInHash, InBytes: int64(len(sampleIn)), AnsHash: sampleAnsHash, AnsBytes: int64(len(sampleAns))}},
	})
	secretGroupJSON, _ := json.Marshal(TestcaseGroupNode{
		Cases: []TestcaseLeaf{{Ordinal: 2, Name: "t1", InHash: secretInHash, InBytes: int64(len(secretIn)), AnsHash: secretAnsHash, AnsBytes: int64(len(secretAns))}},
	})
	sampleGroupHash := cas.SHA256Hex(sampleGroupJSON)
	secretGroupHash := cas.SHA256Hex(secretGroupJSON)

	manifestMap := map[string]any{
		"problemId":     "prob-multi",
		"timeLimitMs":   2000,
		"memoryLimitMb": 256,
		"checker": map[string]any{
			"kind":     "custom",
			"protocol": "icpc",
			"files": []map[string]any{
				{"path": "validator/check.py", "sha256": checkerHash},
			},
		},
		"groups": []map[string]any{
			{"name": "sample", "treeHash": sampleGroupHash},
			{"name": "secret", "treeHash": secretGroupHash},
		},
	}
	manifestBytes, _ := json.Marshal(manifestMap)
	manifestHash := cas.SHA256Hex(manifestBytes)

	allBlobs := map[string][]byte{
		manifestHash:    manifestBytes,
		checkerHash:     pyChecker,
		sampleGroupHash: sampleGroupJSON,
		sampleInHash:    sampleIn,
		sampleAnsHash:   sampleAns,
		secretGroupHash: secretGroupJSON,
		secretInHash:    secretIn,
		secretAnsHash:   secretAns,
	}
	packOrder := []string{manifestHash, checkerHash, sampleGroupHash, sampleInHash, sampleAnsHash, secretGroupHash, secretInHash, secretAnsHash}

	var mu sync.Mutex
	var results []client.ResultRequest
	var manifestPackCalls int
	var fetchBatchCalls int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/cas/manifest-pack":
			mu.Lock()
			manifestPackCalls++
			mu.Unlock()
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Pxl-Cas-Compression", "none")
			w.Header().Set("X-Pxl-Cas-Remaining", "0")
			var hdr [36]byte
			for _, h := range packOrder {
				d, _ := cas.ParseDigest(h)
				data := allBlobs[h]
				copy(hdr[0:32], d[:])
				hdr[32] = byte(len(data) >> 24)
				hdr[33] = byte(len(data) >> 16)
				hdr[34] = byte(len(data) >> 8)
				hdr[35] = byte(len(data))
				_, _ = w.Write(hdr[:])
				_, _ = w.Write(data)
			}
		case "/api/cas/fetch-batch":
			mu.Lock()
			fetchBatchCalls++
			mu.Unlock()
			var req struct {
				Hashes []string `json:"hashes"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Pxl-Cas-Compression", "none")
			var hdr [36]byte
			for _, h := range req.Hashes {
				data, ok := allBlobs[h]
				if !ok {
					continue
				}
				d, _ := cas.ParseDigest(h)
				copy(hdr[0:32], d[:])
				hdr[32] = byte(len(data) >> 24)
				hdr[33] = byte(len(data) >> 16)
				hdr[34] = byte(len(data) >> 8)
				hdr[35] = byte(len(data))
				_, _ = w.Write(hdr[:])
				_, _ = w.Write(data)
			}
		case "/api/judge-workers/result":
			var req client.ResultRequest
			_ = json.NewDecoder(r.Body).Decode(&req)
			mu.Lock()
			results = append(results, req)
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true,"status":"committed"}`))
		default:
			_, _ = w.Write([]byte(`{"ok":true}`))
		}
	}))
	defer srv.Close()

	store, err := cas.Open(t.TempDir(), 32*1024*1024)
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

	// 1. Cold submission: prints (1, N-1) which differs from jury (N/2, N/2) -> must get AC in 1 manifest-pack RTT!
	r.Execute(context.Background(), &client.ClaimedJob{
		JobID:        "job-sub-1",
		Kind:         "submission",
		ContestID:    "contest-1",
		AttemptEpoch: 1,
		SourceCode:   "n = int(input())\nprint(1, n - 1)\n",
		ManifestJSON: manifestMap,
		Payload: map[string]any{
			"language":       "python",
			"manifestSha256": manifestHash,
		},
	})

	// 2. Warm second submission (wrong answer): must make 0 additional CAS HTTP calls!
	r.Execute(context.Background(), &client.ClaimedJob{
		JobID:        "job-sub-2",
		Kind:         "submission",
		ContestID:    "contest-1",
		AttemptEpoch: 1,
		SourceCode:   "n = int(input())\nprint(0, 0)\n",
		ManifestJSON: manifestMap,
		Payload: map[string]any{
			"language":       "python",
			"manifestSha256": manifestHash,
		},
	})

	// 3. Shadow testcase preview on custom checker problem!
	r.Execute(context.Background(), &client.ClaimedJob{
		JobID:        "job-shadow-1",
		Kind:         "shadow_testcase",
		ContestID:    "contest-1",
		AttemptEpoch: 1,
		SourceCode:   "n = int(input())\nprint(2, n - 2)\n",
		ManifestJSON: manifestMap,
		Payload: map[string]any{
			"language":    "python",
			"inSha256":    secretInHash,
			"ansSha256":   secretAnsHash,
			"checkerKind": "custom",
		},
	})

	mu.Lock()
	defer mu.Unlock()
	if manifestPackCalls != 1 || fetchBatchCalls != 0 {
		t.Fatalf("expected exactly 1 single-RTT manifest-pack call and 0 fetch-batch calls across cold+warm+shadow, got pack=%d batch=%d", manifestPackCalls, fetchBatchCalls)
	}
	if len(results) != 3 {
		t.Fatalf("expected 3 posted results, got %d", len(results))
	}
	if results[0].Verdict != "AC" {
		t.Fatalf("job 1 expected AC, got %+v", results[0])
	}
	if results[1].Verdict != "WA" {
		t.Fatalf("job 2 expected WA, got %+v", results[1])
	}
	if results[2].Verdict != "AC" || results[2].PreviewResult == nil || results[2].PreviewResult.NewVerdict != "AC" {
		t.Fatalf("job 3 shadow custom checker expected AC, got %+v", results[2])
	}
}

func TestRunnerFetchMissingBisectsOn413(t *testing.T) {
	blobs := map[string][]byte{}
	hashes := make([]string, 0, 4)
	for _, s := range []string{"blob-1", "blob-2", "blob-3", "blob-4"} {
		h := cas.SHA256Hex([]byte(s))
		blobs[h] = []byte(s)
		hashes = append(hashes, h)
	}

	var calls int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		var req struct {
			Hashes []string `json:"hashes"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if len(req.Hashes) > 2 {
			http.Error(w, "batch exceeds 32 MiB", http.StatusRequestEntityTooLarge)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Pxl-Cas-Compression", "none")
		var hdr [36]byte
		for _, h := range req.Hashes {
			data := blobs[h]
			d, _ := cas.ParseDigest(h)
			copy(hdr[0:32], d[:])
			hdr[32] = byte(len(data) >> 24)
			hdr[33] = byte(len(data) >> 16)
			hdr[34] = byte(len(data) >> 8)
			hdr[35] = byte(len(data))
			_, _ = w.Write(hdr[:])
			_, _ = w.Write(data)
		}
	}))
	defer srv.Close()

	store, err := cas.Open(t.TempDir(), 16*1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	cli, err := client.New([]string{srv.URL}, "test-token")
	if err != nil {
		t.Fatalf("client.New: %v", err)
	}
	r := New(cli, store, nil, 1000, 2)
	if err := r.fetchMissing(context.Background(), "contest-1", hashes); err != nil {
		t.Fatalf("fetchMissing with 413 bisection failed: %v", err)
	}
	if calls != 3 {
		t.Fatalf("expected 3 calls (1x 413 + 2x bisected halves), got %d", calls)
	}
	for _, h := range hashes {
		if !store.Has(h) {
			t.Fatalf("expected blob %s cached after bisection", h)
		}
	}
}


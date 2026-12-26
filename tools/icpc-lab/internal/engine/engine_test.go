package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/corpus"
)

func TestEngineSubmitAndSSEVerdictTracking(t *testing.T) {
	var subSeq atomic.Int64
	var mu sync.Mutex
	dedupToSub := map[string]string{}
	sseCh := make(chan string, 64)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/health/icpc":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"status":"ok","resources":{"rssMb":128.5}}`))
		case r.URL.Path == "/api/icpc/lab-test/stream":
			w.Header().Set("Content-Type", "text/event-stream")
			flusher, _ := w.(http.Flusher)
			_, _ = fmt.Fprint(w, "event: ready\ndata: {\"ok\":true}\n\n")
			flusher.Flush()
			for {
				select {
				case <-r.Context().Done():
					return
				case frame := <-sseCh:
					_, _ = fmt.Fprint(w, frame)
					flusher.Flush()
				}
			}
		case r.URL.Path == "/api/icpc/lab-test/submit":
			var body struct {
				ClientDedupKey string `json:"clientDedupKey"`
				Code           string `json:"code"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			id, dup := dedupToSub[body.ClientDedupKey]
			if !dup {
				id = fmt.Sprintf("sub-%d", subSeq.Add(1))
				dedupToSub[body.ClientDedupKey] = id
			}
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":           true,
				"deduplicated": dup,
				"submission":   map[string]any{"id": id},
			})
			if !dup {
				// Emit matching ground-truth verdict (our test mix uses 100% AC)
				go func(subID string) {
					time.Sleep(15 * time.Millisecond)
					sseCh <- fmt.Sprintf("event: submission_verdict\ndata: {\"submissionId\":%q,\"verdict\":\"AC\"}\n\n", subID)
				}(id)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	m := &Manifest{
		ContestID:   "c-1",
		ContestSlug: "lab-test",
		TargetURL:   srv.URL,
		Problems:    []ProblemRef{{ID: "00000000-0000-4000-8000-000000000001", Letter: "A", Title: "Sum"}},
		Teams:       []TeamRef{{TeamID: "t-1", Name: "Team 1", BearerToken: "tok-1"}},
	}

	eng, err := New(m)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer eng.Close()

	cfg := DefaultLoadConfig()
	cfg.SubsPerMin = 600
	cfg.SpectatorCount = 1
	cfg.IdeRunsPerMin = 0
	cfg.DupRetryPct = 50
	cfg.Mix = corpus.Mix{AC: 100}
	eng.UpdateConfig(cfg)

	if err := eng.Start(); err != nil {
		t.Fatalf("Start: %v", err)
	}

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		snap := eng.Snapshot()
		if snap.Stats.SubmittedOK >= 3 && snap.Stats.VerdictsMatched >= 2 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	eng.Stop()

	// Allow in-flight verdict SSE to drain briefly
	time.Sleep(100 * time.Millisecond)

	snap := eng.Snapshot()
	if snap.Stats.SubmittedOK < 3 {
		t.Fatalf("expected >= 3 submitted OK, got %d", snap.Stats.SubmittedOK)
	}
	if snap.Stats.VerdictsMatched < 2 {
		t.Fatalf("expected >= 2 matched verdicts via SSE, got %d (received=%d)", snap.Stats.VerdictsMatched, snap.Stats.VerdictsReceived)
	}
	if snap.Stats.VerdictsMismatched != 0 {
		t.Fatalf("expected 0 mismatched verdicts, got %d", snap.Stats.VerdictsMismatched)
	}
	md := RenderMarkdownReport(snap)
	if !strings.Contains(md, "PXL ICPC Lab") || !strings.Contains(md, "Ground-Truth Verdict Accuracy") {
		t.Fatalf("unexpected markdown report: %s", md)
	}
}

func TestScoreboardParityCheck(t *testing.T) {
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-projector-key") != "proj-secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"rows":[{"teamId":"t1","rank":1,"solved":3,"penalty":120}]}`))
	}))
	defer cloudSrv.Close()

	var lanPenalty atomic.Int32
	lanPenalty.Store(120)
	lanSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{"rows":[{"teamId":"t1","rank":1,"solved":3,"penalty":%d}]}`, lanPenalty.Load())
	}))
	defer lanSrv.Close()

	m := &Manifest{
		ContestID:    "c-1",
		ContestSlug:  "lab-parity",
		TargetURL:    cloudSrv.URL,
		LanURL:       lanSrv.URL,
		ProjectorKey: "proj-secret",
		Problems:     []ProblemRef{{ID: "00000000-0000-4000-8000-000000000001", Letter: "A"}},
		Teams:        []TeamRef{{TeamID: "t1", Name: "Team 1", BearerToken: "tok-1"}},
	}

	eng, err := New(m)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer eng.Close()

	eng.pollScoreboardParity(context.Background(), m)
	snap := eng.Snapshot()
	if !snap.Parity.Matched || snap.Parity.MismatchCount != 0 {
		t.Fatalf("expected 100%% parity match, got %+v", snap.Parity)
	}

	// Introduce drift on LAN
	lanPenalty.Store(140)
	eng.pollScoreboardParity(context.Background(), m)
	snap = eng.Snapshot()
	if snap.Parity.Matched || snap.Parity.MismatchCount != 1 {
		t.Fatalf("expected 1 mismatch on drift, got %+v", snap.Parity)
	}
}

func TestZombieWorkerFencing409(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/judge-workers/register":
			_, _ = w.Write([]byte(`{"ok":true,"worker":{"workerId":"w-zombie","status":"online"}}`))
		case "/api/judge-workers/claim":
			_, _ = w.Write([]byte(`{"ok":true,"workerStatus":"online","job":{"jobId":"job-1","attemptEpoch":1,"leaseTtlMs":1000}}`))
		case "/api/judge-workers/heartbeat":
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"ok":false,"error":"stale epoch"}`))
		case "/api/judge-workers/result":
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"ok":false,"error":"stale epoch"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	var z zombieController
	if err := z.Start(context.Background(), srv.URL, "worker-secret", ZombieModeStalledHeartbeat); err != nil {
		t.Fatalf("Start zombie: %v", err)
	}
	defer z.Stop()

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		st := z.Snapshot()
		if st.Fenced409Count >= 2 {
			return
		}
		time.Sleep(40 * time.Millisecond)
	}
	t.Fatalf("expected zombie to hit 409 Conflict fencing, got %+v", z.Snapshot())
}

func TestManifestRejectsProductionHost(t *testing.T) {
	m := &Manifest{
		ContestSlug: "prod-test",
		TargetURL:   "https://arena.psutacm.com",
	}
	if err := m.Validate(); err == nil {
		t.Fatal("expected production host manifest to be rejected")
	}
}

func TestApplyChaosRestoreTargetedWires(t *testing.T) {
	var calls []string
	var mu sync.Mutex
	toxiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls = append(calls, r.Method+" "+r.URL.Path)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodGet && r.URL.Path == "/proxies" {
			_, _ = w.Write([]byte(`{"cas_proxy":{"name":"cas_proxy","enabled":true,"toxics":[]},"worker_ingress":{"name":"worker_ingress","enabled":true,"toxics":[]}}`))
			return
		}
		_, _ = w.Write([]byte(`{"name":"ok","enabled":true,"toxics":[]}`))
	}))
	defer toxiSrv.Close()

	m := &Manifest{
		ContestID:    "c-chaos",
		ContestSlug:  "lab-chaos",
		TargetURL:    "http://127.0.0.1:3000",
		ToxiproxyURL: toxiSrv.URL,
	}
	eng, err := New(m)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer eng.Close()

	if err := eng.ApplyChaos(context.Background(), "restore_cas_proxy"); err != nil {
		t.Fatalf("restore_cas_proxy: %v", err)
	}
	if err := eng.ApplyChaos(context.Background(), "restore_worker_ingress"); err != nil {
		t.Fatalf("restore_worker_ingress: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(calls, "\n")
	if !strings.Contains(joined, "POST /proxies/cas_proxy") || !strings.Contains(joined, "DELETE /proxies/cas_proxy/toxics/wifi_latency") {
		t.Fatalf("expected cas_proxy restore calls, got:\n%s", joined)
	}
	if !strings.Contains(joined, "POST /proxies/worker_ingress") || !strings.Contains(joined, "DELETE /proxies/worker_ingress/toxics/wifi_drops") {
		t.Fatalf("expected worker_ingress restore calls, got:\n%s", joined)
	}
}

package loadtest

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestLoadtestSimulatedContestTraffic(t *testing.T) {
	var stateHits, boardHits, clarHits, pdfHits, submitHits, ideHits, sseHits atomic.Int64

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/login"):
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "token": "tok-123"})

		case strings.HasSuffix(r.URL.Path, "/state"):
			stateHits.Add(1)
			const etag = `"state-v1"`
			w.Header().Set("ETag", etag)
			if r.Header.Get("If-None-Match") == etag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok": true,
				"contest": map[string]any{
					"problemsetPdfUrl": "/api/icpc/demo/problemset-pdf/signed.pdf",
				},
				"problems": []map[string]any{
					{"id": "prob-1", "statementPdfUrl": "/api/icpc/demo/problems/prob-1/statement-asset/signed.pdf"},
				},
			})

		case strings.HasSuffix(r.URL.Path, "/scoreboard"):
			boardHits.Add(1)
			const etag = `"board-v1"`
			w.Header().Set("ETag", etag)
			if r.Header.Get("If-None-Match") == etag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true,"rows":[]}`))

		case strings.HasSuffix(r.URL.Path, "/clarifications"):
			clarHits.Add(1)
			const etag = `"clar-v1"`
			w.Header().Set("ETag", etag)
			if r.Header.Get("If-None-Match") == etag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true,"clarifications":[]}`))

		case strings.HasSuffix(r.URL.Path, "/signed.pdf"):
			pdfHits.Add(1)
			w.Header().Set("Content-Type", "application/pdf")
			_, _ = w.Write([]byte("%PDF-1.4\n%fake\n"))

		case strings.HasSuffix(r.URL.Path, "/stream"):
			sseHits.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			flusher, _ := w.(http.Flusher)
			_, _ = fmt.Fprint(w, "event: ready\ndata: {\"ok\":true}\n\n")
			if flusher != nil {
				flusher.Flush()
			}
			<-r.Context().Done()

		case strings.HasSuffix(r.URL.Path, "/submit"):
			submitHits.Add(1)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true,"id":"sub-1"}`))

		case r.URL.Path == "/api/ide/public-run":
			ideHits.Add(1)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true,"stdout":"5\n"}`))

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	rep, err := Run(context.Background(), Config{
		BaseURL:           srv.URL,
		Slug:              "demo",
		Teams:             6,
		Duration:          700 * time.Millisecond,
		PollInterval:      150 * time.Millisecond,
		SubmitsPerMin:     600,
		IdeRunsPerMin:     600,
		UsernamePrefix:    "team",
		Password:          "pass",
		FetchPDF:          true,
		HiddenTabFraction: 0.5,
	})
	if err != nil {
		t.Fatalf("loadtest.Run failed: %v", err)
	}
	if rep.LoggedInTeams != 6 {
		t.Fatalf("expected 6 logged in teams, got %d", rep.LoggedInTeams)
	}
	if rep.TotalErrors != 0 {
		t.Fatalf("expected 0 errors, got %d (report:\n%s)", rep.TotalErrors, rep.FormatSummary())
	}
	if rep.CacheHitRatioPct <= 0 {
		t.Fatalf("expected ETag 304 cache hit ratio > 0, got %.1f%%", rep.CacheHitRatioPct)
	}
	if pdfHits.Load() != 6 {
		t.Fatalf("expected 6 kickoff PDF fetches, got %d", pdfHits.Load())
	}
	if sseHits.Load() < 6 {
		t.Fatalf("expected >=6 SSE connects, got %d", sseHits.Load())
	}
	if submitHits.Load() == 0 || ideHits.Load() == 0 {
		t.Fatalf("expected submit & IDE bursts to fire, got submits=%d ide=%d", submitHits.Load(), ideHits.Load())
	}
	if !strings.Contains(rep.FormatSummary(), "PXL Load Test Summary") {
		t.Fatalf("unexpected summary format: %s", rep.FormatSummary())
	}
}

func TestLoadtestAuthValidationAndTokenCycling(t *testing.T) {
	// Must fail fast when neither password nor tokens is supplied.
	if _, err := Run(context.Background(), Config{
		BaseURL: "http://127.0.0.1:1",
		Slug:    "demo",
		Teams:   4,
	}); err == nil {
		t.Fatalf("expected error when both Password and Tokens are empty")
	}

	var seenAuth [2]atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Authorization") {
		case "Bearer tok-a":
			seenAuth[0].Add(1)
		case "Bearer tok-b":
			seenAuth[1].Add(1)
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/state"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"problems":[]}`))
		case strings.HasSuffix(r.URL.Path, "/scoreboard"), strings.HasSuffix(r.URL.Path, "/clarifications"):
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/stream"):
			w.Header().Set("Content-Type", "text/event-stream")
			flusher, _ := w.(http.Flusher)
			_, _ = fmt.Fprint(w, "event: ready\ndata: {}\n\n")
			if flusher != nil {
				flusher.Flush()
			}
			<-r.Context().Done()
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	rep, err := Run(context.Background(), Config{
		BaseURL:      srv.URL,
		Slug:         "demo",
		Teams:        5,
		Duration:     300 * time.Millisecond,
		PollInterval: 100 * time.Millisecond,
		Tokens:       []string{"tok-a", "tok-b"},
	})
	if err != nil {
		t.Fatalf("expected token-cycling loadtest to succeed: %v", err)
	}
	if rep.LoggedInTeams != 5 {
		t.Fatalf("expected 5 teams using cycled tokens, got %d", rep.LoggedInTeams)
	}
	if seenAuth[0].Load() == 0 || seenAuth[1].Load() == 0 {
		t.Fatalf("expected both tokens to be cycled across teams, got tok-a=%d tok-b=%d", seenAuth[0].Load(), seenAuth[1].Load())
	}
}

func TestLoadtestTelemetryBridgeAndSafety(t *testing.T) {
	// Production and cloud metadata hosts must be rejected up front.
	for _, bad := range []string{
		"https://arena.psutacm.com",
		"https://arena.psutacm.com...",
		"https://judge.psutacm.com",
		"https://psutacm.com",
		"http://169.254.169.254/latest/meta-data",
		"http://[fd00:ec2::254]/latest/meta-data",
		"http://metadata.google.internal",
		"http://user:pass@127.0.0.1:3000",
	} {
		if _, err := Run(context.Background(), Config{
			BaseURL:  bad,
			Slug:     "demo",
			Password: "pass",
		}); err == nil {
			t.Fatalf("expected BaseURL %q to be rejected", bad)
		}
		if _, err := Run(context.Background(), Config{
			BaseURL:   "http://127.0.0.1:3000",
			Slug:      "demo",
			Password:  "pass",
			ReportURL: bad,
			RunToken:  "run-tok",
		}); err == nil {
			t.Fatalf("expected ReportURL %q to be rejected", bad)
		}
	}

	// Setting ReportURL without RunToken must fail fast instead of silently disabling telemetry.
	if _, err := Run(context.Background(), Config{
		BaseURL:   "http://127.0.0.1:3000",
		Slug:      "demo",
		Password:  "pass",
		ReportURL: "http://127.0.0.1:3000/api/icpc/demo/loadtest/telemetry",
	}); err == nil {
		t.Fatalf("expected error when ReportURL is set without RunToken")
	}

	// Redirect to production host or IMDS must be rejected by safeRedirectCheck.
	check := safeRedirectCheck("baseUrl")
	reqProd, _ := http.NewRequest(http.MethodGet, "https://arena.psutacm.com/api/icpc/demo/state", nil)
	if err := check(reqProd, nil); err == nil {
		t.Fatalf("expected redirect to production host to be blocked")
	}
	reqIMDS, _ := http.NewRequest(http.MethodGet, "http://169.254.169.254/latest/meta-data", nil)
	if err := check(reqIMDS, nil); err == nil {
		t.Fatalf("expected redirect to IMDS to be blocked")
	}

	var livePushes, finalPushes, badAuth, observedShed503 atomic.Int64
	bridgeSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer secret-run-tok" {
			badAuth.Add(1)
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if payload["source"] != "pxl-worker" {
			t.Errorf("expected source=pxl-worker, got %v", payload["source"])
		}
		if shed, ok := payload["ideShed503"].(float64); ok && shed > 0 {
			observedShed503.Store(int64(shed))
		}
		if final, _ := payload["final"].(bool); final {
			finalPushes.Add(1)
		} else {
			livePushes.Add(1)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer bridgeSrv.Close()

	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/state"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"problems":[]}`))
		case strings.HasSuffix(r.URL.Path, "/scoreboard"), strings.HasSuffix(r.URL.Path, "/clarifications"):
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true}`))
		case r.URL.Path == "/api/ide/public-run":
			// Simulate Contest Protection Mode shedding IDE traffic with 503.
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"error":"protection mode"}`))
		case strings.HasSuffix(r.URL.Path, "/stream"):
			w.Header().Set("Content-Type", "text/event-stream")
			flusher, _ := w.(http.Flusher)
			_, _ = fmt.Fprint(w, "event: ready\ndata: {}\n\n")
			if flusher != nil {
				flusher.Flush()
			}
			<-r.Context().Done()
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer targetSrv.Close()

	rep, err := Run(context.Background(), Config{
		BaseURL:        targetSrv.URL,
		Slug:           "demo",
		Teams:          3,
		Duration:       350 * time.Millisecond,
		PollInterval:   100 * time.Millisecond,
		IdeRunsPerMin:  600,
		Tokens:         []string{"tok-1"},
		ReportURL:      bridgeSrv.URL + "/api/icpc/demo/loadtest/telemetry",
		RunToken:       "secret-run-tok",
		ReportInterval: 100 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("expected loadtest with telemetry bridge to succeed: %v", err)
	}
	if rep.LoggedInTeams != 3 {
		t.Fatalf("expected 3 teams, got %d", rep.LoggedInTeams)
	}
	if rep.TotalErrors != 0 {
		t.Fatalf("expected IDE 503 shedding not to count as TotalErrors, got %d", rep.TotalErrors)
	}
	if rep.IdeShed503 == 0 {
		t.Fatalf("expected Report.IdeShed503 > 0 for offline --json import fidelity")
	}
	if observedShed503.Load() == 0 {
		t.Fatalf("expected telemetry bridge to report ideShed503 > 0")
	}
	if badAuth.Load() != 0 {
		t.Fatalf("expected 0 unauthorized bridge pushes, got %d", badAuth.Load())
	}
	if livePushes.Load() == 0 {
		t.Fatalf("expected >=1 periodic live telemetry push, got 0")
	}
	if finalPushes.Load() != 1 {
		t.Fatalf("expected exactly 1 final telemetry push, got %d", finalPushes.Load())
	}
}

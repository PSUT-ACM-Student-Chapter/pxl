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

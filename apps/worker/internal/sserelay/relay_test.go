package sserelay

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestSanitizePublicEventPrivacyFilterAndCompaction(t *testing.T) {
	// Public contest events MUST pass and compact multi-line JSON to single line
	compacted, ok := sanitizePublicEvent("scoreboard_delta", "{\n  \"type\": \"scoreboard_delta\",\n  \"contestId\": \"c1\",\n  \"at\": 123\n}")
	if !ok || strings.Contains(string(compacted), "\n") {
		t.Fatalf("expected compacted single-line scoreboard_delta, ok=%v out=%q", ok, string(compacted))
	}
	if _, ok := sanitizePublicEvent("contest_update", `{"type":"contest_update","contestId":"c1","at":123}`); !ok {
		t.Fatal("expected public contest_update to pass")
	}
	if _, ok := sanitizePublicEvent("clarification", `{"type":"clarification","contestId":"c1","at":123}`); !ok {
		t.Fatal("expected broadcast clarification to pass")
	}

	// Private/team-scoped events MUST be dropped
	if _, ok := sanitizePublicEvent("submission_verdict", `{"type":"submission_verdict","submissionId":"s1","verdict":"AC"}`); ok {
		t.Fatal("submission_verdict MUST be filtered out")
	}
	if _, ok := sanitizePublicEvent("submission_progress", `{"type":"submission_progress","submissionId":"s1"}`); ok {
		t.Fatal("submission_progress MUST be filtered out")
	}
	if _, ok := sanitizePublicEvent("clarification", `{"type":"clarification","teamId":"team-42"}`); ok {
		t.Fatal("team-scoped clarification MUST be filtered out")
	}
	if _, ok := sanitizePublicEvent("contest_update", `{"type":"contest_update","userId":"user-9"}`); ok {
		t.Fatal("user-scoped event MUST be filtered out")
	}
}

func TestRelayFanOutScoreboardCacheAnd401Purge(t *testing.T) {
	var upstreamSbHits atomic.Int64
	var revokeKey atomic.Bool
	upstreamEvents := make(chan string, 16)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if revokeKey.Load() || r.Header.Get("x-projector-key") != "proj-key-123" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/icpc/regional/stream":
			w.Header().Set("Content-Type", "text/event-stream")
			flusher := w.(http.Flusher)
			_, _ = fmt.Fprint(w, "event: ready\ndata: {\"ok\":true}\n\n")
			flusher.Flush()
			for {
				select {
				case <-r.Context().Done():
					return
				case frame := <-upstreamEvents:
					_, _ = fmt.Fprint(w, frame)
					flusher.Flush()
				}
			}
		case "/api/icpc/regional/scoreboard":
			upstreamSbHits.Add(1)
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("ETag", `"sb-v1"`)
			_, _ = w.Write([]byte(`{"ok":true,"rows":[{"teamId":"t1","rank":1,"solved":2}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	relay, err := New(Config{
		UpstreamURL:        upstream.URL,
		ContestSlug:        "regional",
		ProjectorKey:       "proj-key-123",
		MaxClients:         100,
		ScoreboardCacheTTL: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("New relay: %v", err)
	}
	defer relay.CloseIdleConnections()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go relay.RunUpstreamLoop(ctx)

	relaySrv := httptest.NewServer(relay.Handler())
	defer relaySrv.Close()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && !relay.upstreamConnected.Load() {
		time.Sleep(20 * time.Millisecond)
	}
	if !relay.upstreamConnected.Load() {
		t.Fatal("relay did not connect to upstream SSE")
	}

	readOneEvent := func() (<-chan string, func()) {
		cctx, ccancel := context.WithCancel(context.Background())
		out := make(chan string, 8)
		go func() {
			req, _ := http.NewRequestWithContext(cctx, http.MethodGet, relaySrv.URL+"/api/icpc/regional/stream", nil)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				return
			}
			defer resp.Body.Close()
			sc := bufio.NewScanner(resp.Body)
			for sc.Scan() {
				line := sc.Text()
				if strings.HasPrefix(line, "event:") {
					out <- strings.TrimSpace(strings.TrimPrefix(line, "event:"))
				}
			}
		}()
		return out, ccancel
	}

	ch1, close1 := readOneEvent()
	defer close1()
	ch2, close2 := readOneEvent()
	defer close2()

	for _, ch := range []<-chan string{ch1, ch2} {
		select {
		case ev := <-ch:
			if ev != "ready" {
				t.Fatalf("expected ready, got %q", ev)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for ready event")
		}
	}

	// Send private verdict (must be filtered) followed by public scoreboard_delta (must reach both clients)
	upstreamEvents <- "event: submission_verdict\ndata: {\"submissionId\":\"s1\",\"verdict\":\"AC\",\"teamId\":\"t1\"}\n\n"
	upstreamEvents <- "event: scoreboard_delta\ndata: {\"type\":\"scoreboard_delta\",\"contestId\":\"c1\",\"at\":12345}\n\n"

	for idx, ch := range []<-chan string{ch1, ch2} {
		select {
		case ev := <-ch:
			if ev != "scoreboard_delta" {
				t.Fatalf("client %d expected scoreboard_delta (private verdict must be filtered), got %q", idx, ev)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("client %d timed out waiting for scoreboard_delta", idx)
		}
	}

	// Scoreboard endpoint serves from RAM cache and supports weak ETag 304
	for i := 0; i < 5; i++ {
		resp, err := http.Get(relaySrv.URL + "/api/icpc/regional/scoreboard")
		if err != nil || resp.StatusCode != http.StatusOK {
			t.Fatalf("scoreboard request %d failed: %v", i, err)
		}
		resp.Body.Close()
	}
	if upstreamSbHits.Load() > 2 {
		t.Fatalf("expected RAM scoreboard caching to coalesce requests, got %d upstream hits", upstreamSbHits.Load())
	}

	req304, _ := http.NewRequest(http.MethodGet, relaySrv.URL+"/api/icpc/regional/scoreboard", nil)
	req304.Header.Set("If-None-Match", `W/"sb-v1"`)
	resp304, err := http.DefaultClient.Do(req304)
	if err != nil || resp304.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified for weak ETag, got status=%v err=%v", resp304, err)
	}
	resp304.Body.Close()

	// Revoking projector key must purge cached scoreboard on refresh
	revokeKey.Store(true)
	if _, _, err := relay.getScoreboard(context.Background(), true); err == nil {
		t.Fatal("expected revoked projector key to purge cache and return error")
	}
}

func TestConfigValidation(t *testing.T) {
	if _, err := New(Config{
		UpstreamURL:  "http://staging.example.com",
		ContestSlug:  "c1",
		ProjectorKey: "k1",
	}); err == nil {
		t.Fatal("expected plaintext non-loopback upstream to be rejected without --allow-insecure-upstream")
	}
	if _, err := New(Config{
		UpstreamURL:  "http://127.0.0.1:3000",
		ContestSlug:  "bad/{slug}",
		ProjectorKey: "k1",
	}); err == nil {
		t.Fatal("expected invalid slug with braces/slash to be rejected")
	}
}

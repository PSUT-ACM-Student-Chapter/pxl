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
)

func TestPlaybookPresetsAndConfigClamp(t *testing.T) {
	cfg := DefaultLoadConfig()
	cfg.PollIntervalSec = 999
	cfg.HiddenTabPct = 250
	cfg.Mix.AC = -10
	cfg.Clamp()
	if cfg.PollIntervalSec != 60 || cfg.HiddenTabPct != 100 || cfg.Mix.AC != 0 {
		t.Fatalf("unexpected clamped config: %+v", cfg)
	}

	var etagHits atomic.Int64
	var pdfHits atomic.Int64
	var telemetryPosts atomic.Int64
	var lastTelemetryMu sync.Mutex
	var lastTelemetry map[string]any
	var lastControlAction string
	var controlFailMode atomic.Bool
	var subSeq atomic.Int64

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/api/health/icpc"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"status":"ok"}`))
		case strings.HasSuffix(r.URL.Path, "/state"):
			if r.Header.Get("If-None-Match") == `"v1"` {
				etagHits.Add(1)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", `"v1"`)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"contest":{"problemsetPdfUrl":"/api/icpc/demo/problemset-pdf/tok"},"problems":[{"id":"p1"}]}`))
		case strings.HasSuffix(r.URL.Path, "/clarifications"):
			if r.Header.Get("If-None-Match") == `"c1"` {
				etagHits.Add(1)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", `"c1"`)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/scoreboard"):
			// Simulate realistic mutating scoreboard (always 200 OK with changing ETag) to ensure
			// the ETag 304 invariant does NOT false-fail during active write drills.
			w.Header().Set("ETag", fmt.Sprintf(`"sb-%d"`, subSeq.Add(1)))
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.Contains(r.URL.Path, "/problemset-pdf/"):
			if r.Header.Get("Authorization") != "" {
				t.Errorf("signed CDN PDF request must omit Authorization header")
			}
			pdfHits.Add(1)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("%PDF-1.4"))
		case strings.HasSuffix(r.URL.Path, "/submit"):
			id := fmt.Sprintf("sub-%d", subSeq.Add(1))
			w.Header().Set("Content-Type", "application/json")
			_, _ = fmt.Fprintf(w, `{"ok":true,"submission":{"id":%q}}`, id)
		case strings.HasSuffix(r.URL.Path, "/api/ide/public-run"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/stream"):
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			<-r.Context().Done()
		case strings.HasSuffix(r.URL.Path, "/loadtest/telemetry"):
			if r.Header.Get("Authorization") != "Bearer run-tok-123" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			var decoded map[string]any
			if err := json.NewDecoder(r.Body).Decode(&decoded); err == nil {
				lastTelemetryMu.Lock()
				lastTelemetry = decoded
				lastTelemetryMu.Unlock()
			}
			telemetryPosts.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/loadtest/control"):
			if r.Header.Get("Authorization") != "Bearer ctrl-tok-456" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			if controlFailMode.Load() {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"ok":false,"error":"staging only"}`))
				return
			}
			var body struct {
				Action string `json:"action"`
				Value  any    `json:"value"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			lastControlAction = body.Action
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"contestDayMode":true,"scalingPreset":"large","protectionMode":true,"message":"Contest Day Mode enabled"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	teams := make([]TeamRef, 4)
	for i := range teams {
		teams[i] = TeamRef{
			TeamID:      fmt.Sprintf("t%d", i+1),
			Name:        fmt.Sprintf("Team %d", i+1),
			BearerToken: fmt.Sprintf("tok-%d", i+1),
		}
	}
	manifest := &Manifest{
		ContestID:       "c-demo",
		ContestSlug:     "demo",
		TargetURL:       srv.URL,
		ReportURL:       srv.URL + "/api/icpc/demo/loadtest/telemetry",
		RunToken:        "run-tok-123",
		LabControlToken: "ctrl-tok-456",
		Problems:        []ProblemRef{{ID: "p1", Letter: "A", Title: "Sum"}},
		Teams:           teams,
	}

	eng, err := New(manifest)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer eng.Close()

	// Verify manifest summary exposes flags without leaking tokens
	snap := eng.Snapshot()
	if !snap.ManifestSummary.HasArenaControl || !snap.ManifestSummary.HasTelemetryBridge {
		t.Fatalf("expected HasArenaControl & HasTelemetryBridge to be true: %+v", snap.ManifestSummary)
	}
	rawSnap, _ := json.Marshal(snap)
	if strings.Contains(string(rawSnap), "run-tok-123") || strings.Contains(string(rawSnap), "ctrl-tok-456") {
		t.Fatal("SECURITY: Snapshot leaked runToken or labControlToken")
	}

	// Verify ConfigureTelemetryBridge blocks production URLs
	if err := eng.ConfigureTelemetryBridge("https://arena.psutacm.com/api/icpc/demo/loadtest/telemetry", "tok"); err == nil {
		t.Fatal("expected ConfigureTelemetryBridge to block production URL")
	}

	// Verify Arena remote control allowlist, value validation, success, and remote 403 error handling
	if _, err := eng.ApplyArenaControl(context.Background(), "drop_database", true); err == nil {
		t.Fatal("expected unsupported arena control action to fail")
	}
	if _, err := eng.ApplyArenaControl(context.Background(), "scaling_preset", "invalid"); err == nil {
		t.Fatal("expected invalid scaling_preset value to fail")
	}
	res, err := eng.ApplyArenaControl(context.Background(), "contest_day_mode", true)
	if err != nil || res["ok"] != true || lastControlAction != "contest_day_mode" {
		t.Fatalf("ApplyArenaControl failed: err=%v res=%v action=%q", err, res, lastControlAction)
	}
	controlFailMode.Store(true)
	if _, err := eng.ApplyArenaControl(context.Background(), "protection_mode", true); err == nil {
		t.Fatal("expected remote 403 to return error")
	}
	controlFailMode.Store(false)

	// Verify HiddenTabPct reserves visible submitting teams and leaves trailing spectators to cycle
	// even when len(Teams) == SpectatorCount (4 teams, 4 spectators, 25% hidden -> 3 covered, 1 cycling)
	hiddenCfg := DefaultLoadConfig()
	hiddenCfg.SubsPerMin = 0
	hiddenCfg.SpectatorCount = 4
	hiddenCfg.HiddenTabPct = 25
	eng.UpdateConfig(hiddenCfg)
	if err := eng.Start(); err != nil {
		t.Fatalf("Start: %v", err)
	}
	if gotCap := eng.coveredTeamCap.Load(); gotCap != 3 {
		t.Fatalf("expected coveredTeamCap=3 for 4 teams with 25%% hidden tabs, got %d", gotCap)
	}
	eng.StopLoad()

	// Verify kickoff_300 preset sets expected 300-team config, fetches PDF, polls ETags, and passes low-churn ETag invariant even with mutating /scoreboard
	if err := eng.ApplyScenario(context.Background(), "kickoff_300"); err != nil {
		t.Fatalf("ApplyScenario(kickoff_300): %v", err)
	}
	gotCfg := eng.Snapshot().Config
	if gotCfg.SubsPerMin != 180 || gotCfg.SpectatorCount != 300 || gotCfg.IdeRunsPerMin != 100 || !gotCfg.FetchPDF || gotCfg.HiddenTabPct != 25 || gotCfg.PollIntervalSec != 10 {
		t.Fatalf("unexpected kickoff_300 config: %+v", gotCfg)
	}

	gotCfg.PollIntervalSec = 1
	eng.UpdateConfig(gotCfg)

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		st := eng.Snapshot().Stats
		if pdfHits.Load() > 0 && st.LowChurnPollCond >= 10 {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	eng.StopLoad()

	if pdfHits.Load() == 0 {
		t.Fatal("expected kickoff_300 to fetch statement/problemset PDF")
	}
	if etagHits.Load() == 0 {
		t.Fatal("expected ETag If-None-Match 304 hits during polling")
	}
	postSnap := eng.Snapshot()
	if postSnap.Stats.LowChurnPollCond < 10 || postSnap.Stats.LowChurnCacheHitPct < 90.0 {
		t.Fatalf("expected >=90%% low-churn ETag hit ratio even while /scoreboard mutates, got cond=%d ratio=%.1f%%", postSnap.Stats.LowChurnPollCond, postSnap.Stats.LowChurnCacheHitPct)
	}
	if !postSnap.TelemetryBridge.LastOK || postSnap.TelemetryBridge.SuccessCount == 0 {
		t.Fatalf("expected TelemetryBridge.LastOK=true, got %+v", postSnap.TelemetryBridge)
	}
	lastTelemetryMu.Lock()
	if lastTelemetry == nil || lastTelemetry["source"] != "icpc-lab" || lastTelemetry["final"] != true {
		t.Fatalf("unexpected telemetry payload: %+v", lastTelemetry)
	}
	lastTelemetryMu.Unlock()

	// Verify SetManifestIfEmpty does NOT overwrite an existing manifest, and SetManifest resets prior contest stats
	loadedNow, err := eng.SetManifestIfEmpty(&Manifest{
		ContestID:   "c-other",
		ContestSlug: "other",
		TargetURL:   srv.URL,
		Problems:    manifest.Problems,
		Teams:       manifest.Teams,
	})
	if err != nil || loadedNow || eng.Manifest().ContestSlug != "demo" {
		t.Fatalf("SetManifestIfEmpty should not overwrite existing manifest: loaded=%v err=%v", loadedNow, err)
	}
	if err := eng.SetManifest(&Manifest{
		ContestID:   "c-new",
		ContestSlug: "new-contest",
		TargetURL:   srv.URL,
		Problems:    manifest.Problems,
		Teams:       manifest.Teams,
	}); err != nil {
		t.Fatalf("SetManifest swap failed: %v", err)
	}
	swappedSnap := eng.Snapshot()
	if swappedSnap.Stats.PollRequests != 0 || swappedSnap.Stats.PdfRequests != 0 || swappedSnap.Stats.SubmittedOK != 0 {
		t.Fatalf("expected manifest swap to reset prior contest stats, got %+v", swappedSnap.Stats)
	}

	// Verify other new presets activate cleanly
	for _, preset := range []string{"quick_smoke", "freeze_surge_300", "ide_storm"} {
		if err := eng.ApplyScenario(context.Background(), preset); err != nil {
			t.Fatalf("ApplyScenario(%s): %v", preset, err)
		}
		eng.StopLoad()
	}

	// Verify concurrent Start / StopLoad does not panic on WaitGroup reuse under -race
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; i < 6; i++ {
			_ = eng.Start()
			time.Sleep(10 * time.Millisecond)
			eng.StopLoad()
		}
	}()
	for i := 0; i < 6; i++ {
		_ = eng.Start()
		eng.StopLoad()
	}
	<-done
}

func TestManifestValidationBlocksUnsafeReportPDFAndSlug(t *testing.T) {
	badCases := []string{
		`{"contestSlug":"x","targetUrl":"http://127.0.0.1:3000","reportUrl":"https://arena.psutacm.com/api/icpc/x/loadtest/telemetry"}`,
		`{"contestSlug":"x","targetUrl":"http://127.0.0.1:3000","pdfUrl":"https://evil.example/a.pdf"}`,
		`{"contestSlug":"x","targetUrl":"http://127.0.0.1:3000","pdfUrl":"/api/icpc/../secret"}`,
		`{"contestSlug":"..","targetUrl":"http://127.0.0.1:3000"}`,
		`{"contestSlug":"a/b","targetUrl":"http://127.0.0.1:3000"}`,
		"{\"contestSlug\":\"demo\\ninjected\",\"targetUrl\":\"http://127.0.0.1:3000\"}",
	}
	for _, raw := range badCases {
		if _, err := ParseManifestJSON([]byte(raw)); err == nil {
			t.Fatalf("expected manifest %s to be rejected", raw)
		}
	}
}

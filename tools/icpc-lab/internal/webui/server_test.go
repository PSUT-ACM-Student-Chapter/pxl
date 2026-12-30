package webui

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/engine"
)

func TestWebUIServerEndpointsAndCSRF(t *testing.T) {
	eng, err := engine.New(&engine.Manifest{
		ContestID:   "c-1",
		ContestSlug: "lab-ui-test",
		TargetURL:   "http://127.0.0.1:3000",
		Problems:    []engine.ProblemRef{{ID: "00000000-0000-4000-8000-000000000001", Letter: "A"}},
		Teams:       []engine.TeamRef{{TeamID: "t-1", Name: "Team 1", BearerToken: "secret-team-token"}},
		WorkerTokens: engine.WorkerTokens{
			Official: "lab-official-tok",
		},
	})
	if err != nil {
		t.Fatalf("engine.New: %v", err)
	}
	defer eng.Close()

	srv := NewServer(eng)

	// 1. Index serves HTML with CSP
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "PXL ICPC Lab") {
		t.Fatalf("GET / unexpected: code=%d", rec.Code)
	}
	if rec.Header().Get("Content-Security-Policy") == "" {
		t.Fatal("missing CSP header on /")
	}

	// 2. GET /api/state never leaks team bearer tokens
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/state", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/state failed: %d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "secret-team-token") {
		t.Fatal("SECURITY: /api/state leaked team bearer token")
	}

	// 3. Cross-origin POST & non-JSON POST rejected
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/reset", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin POST, got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/reset", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "text/plain")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for non-JSON POST, got %d", rec.Code)
	}

	// 4. Join commands emit --arenas, include chaos proxy port, and block injection / production hosts
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/join-commands?pool=official&chaos=1&host=192.168.1.50", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/join-commands failed: %d", rec.Code)
	}
	var joinResp struct {
		OK         bool   `json:"ok"`
		ArenaURL   string `json:"arenaUrl"`
		LinuxCmd   string `json:"linuxCmd"`
		WindowsCmd string `json:"windowsCmd"`
		DockerCmd  string `json:"dockerCmd"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &joinResp); err != nil {
		t.Fatalf("parse join-commands: %v", err)
	}
	if !joinResp.OK || joinResp.ArenaURL != "http://192.168.1.50:18081" ||
		!strings.Contains(joinResp.LinuxCmd, "--arenas http://192.168.1.50:18081") ||
		!strings.Contains(joinResp.WindowsCmd, "pxl-worker.exe join --arenas") ||
		!strings.Contains(joinResp.DockerCmd, "--privileged") {
		t.Fatalf("unexpected join commands: %+v", joinResp)
	}

	// Reject shell metacharacters and production host in ?host=
	for _, badHost := range []string{"127.0.0.1;id", "$(whoami)", "arena.psutacm.com", "127.0.0.1 | sh"} {
		rec = httptest.NewRecorder()
		srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/join-commands?host="+url.QueryEscape(badHost), nil))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for unsafe host %q, got %d", badHost, rec.Code)
		}
	}

	// 5. Markdown report download works
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/report.md", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "# PXL ICPC Lab") {
		t.Fatalf("GET /api/report.md failed: %d", rec.Code)
	}
}

func TestWebUIManifestUploadAndArenaControl(t *testing.T) {
	eng, err := engine.New(nil)
	if err != nil {
		t.Fatalf("engine.New(nil): %v", err)
	}
	defer eng.Close()

	srv := NewServer(eng)

	// 0. Non-loopback client cannot upload manifests
	validPayload := `{"contestId":"c-2","contestSlug":"staging-300","targetUrl":"http://127.0.0.1:3000","problems":[{"id":"p1","letter":"A"}],"teams":[{"teamId":"t1","name":"T1","bearerToken":"secret-tok-upload"}]}`
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/manifest", strings.NewReader(validPayload))
	req.RemoteAddr = "192.168.1.99:5555"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://127.0.0.1:7070")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-loopback manifest upload, got %d", rec.Code)
	}

	// 1. Production domain manifest is rejected
	prodPayload := `{"contestSlug":"prod","targetUrl":"https://arena.psutacm.com","problems":[{"id":"p1","letter":"A"}],"teams":[{"teamId":"t1","name":"T1","bearerToken":"tok"}]}`
	req = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/manifest", strings.NewReader(prodPayload))
	req.RemoteAddr = "127.0.0.1:5555"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://127.0.0.1:7070")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "SAFETY BLOCK") {
		t.Fatalf("expected production manifest to be blocked, got %d: %s", rec.Code, rec.Body.String())
	}

	// 2. Valid staging manifest loads cleanly without restarting server
	req = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/manifest", strings.NewReader(validPayload))
	req.RemoteAddr = "127.0.0.1:5555"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://127.0.0.1:7070")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"staging-300"`) {
		t.Fatalf("expected 200 on valid manifest upload, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "secret-tok-upload") {
		t.Fatal("SECURITY: /api/manifest response leaked bearer token")
	}

	// 3. Arena control without labControlToken returns 400 cleanly
	req = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/arena-control", strings.NewReader(`{"action":"contest_day_mode","value":true}`))
	req.RemoteAddr = "127.0.0.1:5555"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://127.0.0.1:7070")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 without labControlToken, got %d", rec.Code)
	}

	// 4. Oversized manifest (> 2 MiB) returns 413
	huge := strings.Repeat("a", maxManifestUploadBytes+64)
	req = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/manifest", strings.NewReader(huge))
	req.RemoteAddr = "127.0.0.1:5555"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://127.0.0.1:7070")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized manifest, got %d", rec.Code)
	}

	// 5. Swapping manifest while load is running returns 409 Conflict
	if err := eng.Start(); err != nil {
		t.Fatalf("eng.Start: %v", err)
	}
	defer eng.StopLoad()
	req = httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7070/api/manifest", strings.NewReader(validPayload))
	req.RemoteAddr = "127.0.0.1:5555"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://127.0.0.1:7070")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 Conflict while running, got %d: %s", rec.Code, rec.Body.String())
	}
}

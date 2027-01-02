package localui

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateLoopbackAddr(t *testing.T) {
	allowed := []string{"127.0.0.1:8091", "localhost:8091", "[::1]:8091", "127.0.0.1:0"}
	for _, a := range allowed {
		if err := ValidateLoopbackAddr(a); err != nil {
			t.Fatalf("expected loopback addr %q to pass, got %v", a, err)
		}
	}
	rejected := []string{"0.0.0.0:8091", ":8091", "192.168.1.50:8091", "10.0.0.5:8091", "example.com:8091", "[::]:8091"}
	for _, a := range rejected {
		if err := ValidateLoopbackAddr(a); err == nil {
			t.Fatalf("expected non-loopback addr %q to be rejected", a)
		}
	}
}

func TestEnvFileRoundTripAndInjectionRejection(t *testing.T) {
	dir := t.TempDir()
	envPath := filepath.Join(dir, "pxl-worker.env")

	cfg := WorkerConfig{
		Arenas:    "https://arena.psutacm.com",
		Token:     "pxl_wrk_supersecret123",
		Name:      "Lab-301-PC-01",
		Pool:      "official",
		Slots:     4,
		CasDir:    filepath.Join(dir, "cas"),
		CasMaxGB:  8,
		Isolation: "auto",
		PeerSite:  "psut-lab-a",
	}
	if err := SaveEnvFile(envPath, cfg); err != nil {
		t.Fatalf("SaveEnvFile failed: %v", err)
	}
	info, err := os.Stat(envPath)
	if err != nil {
		t.Fatalf("stat env file: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 permissions, got %o", info.Mode().Perm())
	}

	loaded, err := LoadEnvFile(envPath, DefaultWorkerConfig(filepath.Join(dir, "cas")))
	if err != nil {
		t.Fatalf("LoadEnvFile failed: %v", err)
	}
	if loaded.Token != cfg.Token || loaded.Name != cfg.Name || loaded.Slots != 4 || loaded.CasMaxGB != 8 || loaded.PeerSite != "psut-lab-a" || !loaded.HasToken {
		t.Fatalf("round-trip mismatch: got %+v", loaded)
	}

	// Reject newline and shell metacharacter injection
	for _, badName := range []string{"Lab\nPXL_WORKER_POOL=reference", "Lab$(whoami)", "Lab`id`", "Lab;rm -rf /"} {
		bad := cfg
		bad.Name = badName
		if err := SaveEnvFile(envPath, bad); err == nil {
			t.Fatalf("expected unsafe Name %q to fail", badName)
		}
	}
}

func TestLocalUIServerSecurityAndPairing(t *testing.T) {
	mockArena := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/judge-workers/pair" || r.Method != http.MethodPost {
			http.NotFound(w, r)
			return
		}
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["code"] != "123-456" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"ok":false,"error":"Invalid code"}`))
			return
		}
		if body["name"] != "" {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"ok":false,"error":"unexpected hostname override"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"token":"pxl_wrk_paired_secret_999","nodeId":"wrk-lab-1","name":"Lab-1","pool":"official","slots":4}`))
	}))
	defer mockArena.Close()

	baseCfg := DefaultWorkerConfig("/tmp/cas")
	baseCfg.Arenas = mockArena.URL
	baseCfg.PeerSite = "psut-lab-a"
	state := NewRuntimeState("0.5.0", "/tmp/pxl-worker.env", baseCfg)
	var applied WorkerConfig
	srv := NewServer(state, Controls{
		ApplyConfig: func(cfg WorkerConfig) error {
			applied = cfg
			state.SetConfig(cfg)
			return nil
		},
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. DNS rebinding / non-loopback Host header MUST fail with 403 on ALL routes (including GET /).
	reqRebind, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/status", nil)
	reqRebind.Host = "evil.example:8091"
	respRebind, err := http.DefaultClient.Do(reqRebind)
	if err != nil {
		t.Fatal(err)
	}
	respRebind.Body.Close()
	if respRebind.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on non-loopback Host header, got %d", respRebind.StatusCode)
	}

	// 2. Mutating POST without CSRF token MUST fail with 403.
	resp, err := http.Post(ts.URL+"/api/action", "application/json", strings.NewReader(`{"action":"pause"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 without CSRF token, got %d", resp.StatusCode)
	}

	// 3. Cross-origin POST with valid CSRF token MUST fail with 403.
	reqCross, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/action", strings.NewReader(`{"action":"pause"}`))
	reqCross.Header.Set("X-PXL-CSRF", srv.CSRFToken())
	reqCross.Header.Set("Origin", "https://evil.example")
	respCross, err := http.DefaultClient.Do(reqCross)
	if err != nil {
		t.Fatal(err)
	}
	respCross.Body.Close()
	if respCross.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin POST, got %d", respCross.StatusCode)
	}

	// 4. Reject invalid Arena URLs (userinfo / query / metadata IP) and untrusted pairing hosts (SSRF).
	for _, badArena := range []string{
		"https://user:pass@arena.example?foo=bar",
		"http://169.254.169.254",
		"https://untrusted-ssrf.example",
	} {
		badSetup, _ := json.Marshal(map[string]any{
			"authMode":    "pair",
			"pairingCode": "123-456",
			"arenas":      badArena,
		})
		reqBadURL, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/setup", bytes.NewReader(badSetup))
		reqBadURL.Header.Set("Content-Type", "application/json")
		reqBadURL.Header.Set("X-PXL-CSRF", srv.CSRFToken())
		respBadURL, err := http.DefaultClient.Do(reqBadURL)
		if err != nil {
			t.Fatal(err)
		}
		respBadURL.Body.Close()
		if respBadURL.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400 on invalid/untrusted Arena URL %q, got %d", badArena, respBadURL.StatusCode)
		}
	}

	// 5. Valid 6-digit pairing with blank name does NOT send OS hostname override, preserves PeerSite & Admin name, saves secret, and NEVER echoes it in /api/status.
	setupPayload, _ := json.Marshal(map[string]any{
		"authMode":    "pair",
		"pairingCode": "123-456",
		"arenas":      mockArena.URL,
		"name":        "",
	})
	reqPair, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/setup", bytes.NewReader(setupPayload))
	reqPair.Header.Set("Content-Type", "application/json")
	reqPair.Header.Set("X-PXL-CSRF", srv.CSRFToken())
	respPair, err := http.DefaultClient.Do(reqPair)
	if err != nil {
		t.Fatal(err)
	}
	defer respPair.Body.Close()
	if respPair.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on valid pairing, got %d", respPair.StatusCode)
	}
	if applied.Token != "pxl_wrk_paired_secret_999" || applied.Name != "Lab-1" || applied.Slots != 4 || applied.PeerSite != "psut-lab-a" {
		t.Fatalf("expected paired token, Admin name, slots & preserved PeerSite, got %+v", applied)
	}

	statusResp, err := http.Get(ts.URL + "/api/status")
	if err != nil {
		t.Fatal(err)
	}
	defer statusResp.Body.Close()
	var rawBuf bytes.Buffer
	_, _ = rawBuf.ReadFrom(statusResp.Body)
	if strings.Contains(rawBuf.String(), "pxl_wrk_paired_secret_999") {
		t.Fatalf("SECURITY VIOLATION: /api/status leaked plaintext worker token!")
	}
	if !strings.Contains(rawBuf.String(), `"hasToken":true`) {
		t.Fatalf("expected hasToken:true in /api/status, got %s", rawBuf.String())
	}

	// 6. Read-only CLI join mode (ApplyConfig == nil) returns 409 Conflict instead of lying 200 OK.
	roSrv := NewServer(state, Controls{})
	roTs := httptest.NewServer(roSrv.Handler())
	defer roTs.Close()
	reqRO, _ := http.NewRequest(http.MethodPost, roTs.URL+"/api/setup", bytes.NewReader(setupPayload))
	reqRO.Header.Set("Content-Type", "application/json")
	reqRO.Header.Set("X-PXL-CSRF", roSrv.CSRFToken())
	respRO, err := http.DefaultClient.Do(reqRO)
	if err != nil {
		t.Fatal(err)
	}
	respRO.Body.Close()
	if respRO.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 in read-only CLI mode, got %d", respRO.StatusCode)
	}
}

func TestIsAllowedPairOrigin(t *testing.T) {
	allowed := []string{
		"https://arena.psutacm.com",
		"https://judge.psutacm.com",
		"https://dev-arena.psutacm.com",
		"http://arena.lan:3000",
		"http://pxl-lab.local:3000",
		"http://10.10.0.5:3000",
		"http://192.168.1.20:3000",
		"http://172.16.5.4:3000",
		"http://127.0.0.1:3000",
	}
	for _, raw := range allowed {
		if _, ok := isAllowedPairOrigin(raw, nil); !ok {
			t.Errorf("expected %q to be allowed for pairing", raw)
		}
	}

	blocked := []string{
		"http://169.254.169.254",
		"http://169.254.169.254/latest/meta-data",
		"http://[fd00:ec2::254]",
		"http://[fd00:0ec2::254]",
		"http://[fd00:ec2:0:0:0:0:0:254]",
		"http://0.0.0.0:3000",
		"https://evil.example.com",
		"http://arena.psutacm.com",
	}
	for _, raw := range blocked {
		if _, ok := isAllowedPairOrigin(raw, nil); ok {
			t.Errorf("expected %q to be blocked for pairing", raw)
		}
	}
}

package webui

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/engine"
	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/safety"
)

//go:embed index.html
var indexHTML []byte

var (
	safeHostnameRe = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$`)
	safeTokenRe    = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)
)

// Server serves the embedded ICPC Lab Live UI and JSON control API.
type Server struct {
	eng          *engine.Engine
	manifestPath string
	mux          *http.ServeMux
}

func NewServer(eng *engine.Engine) *Server {
	return NewServerWithManifestPath(eng, "")
}

func NewServerWithManifestPath(eng *engine.Engine, manifestPath string) *Server {
	s := &Server{
		eng:          eng,
		manifestPath: strings.TrimSpace(manifestPath),
		mux:          http.NewServeMux(),
	}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "no-referrer")
	s.mux.ServeHTTP(w, r)
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /", s.handleIndex)
	s.mux.HandleFunc("GET /api/state", s.handleState)
	s.mux.HandleFunc("POST /api/manifest", s.requireSameOrigin(s.handleUploadManifest))
	s.mux.HandleFunc("POST /api/arena-control", s.requireSameOrigin(s.handleArenaControl))
	s.mux.HandleFunc("POST /api/config", s.requireSameOrigin(s.handleConfig))
	s.mux.HandleFunc("POST /api/start", s.requireSameOrigin(s.handleStart))
	s.mux.HandleFunc("POST /api/stop", s.requireSameOrigin(s.handleStop))
	s.mux.HandleFunc("POST /api/reset", s.requireSameOrigin(s.handleReset))
	s.mux.HandleFunc("POST /api/burst", s.requireSameOrigin(s.handleBurst))
	s.mux.HandleFunc("POST /api/chaos", s.requireSameOrigin(s.handleChaos))
	s.mux.HandleFunc("POST /api/scenario", s.requireSameOrigin(s.handleScenario))
	s.mux.HandleFunc("POST /api/zombie", s.requireSameOrigin(s.handleZombie))
	s.mux.HandleFunc("GET /api/join-commands", s.handleJoinCommands)
	s.mux.HandleFunc("GET /api/report.md", s.handleReportMD)
	s.mux.HandleFunc("GET /api/report.json", s.handleReportJSON)
}

func (s *Server) requireSameOrigin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
		if !strings.HasPrefix(ct, "application/json") {
			writeJSON(w, http.StatusUnsupportedMediaType, map[string]any{"ok": false, "error": "Content-Type must be application/json"})
			return
		}
		if sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site"))); sfs != "" && sfs != "same-origin" && sfs != "none" {
			writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "cross-site request rejected"})
			return
		}
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if origin != "" {
			parsed, err := url.Parse(origin)
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || !strings.EqualFold(parsed.Host, r.Host) {
				writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "cross-origin mutation rejected"})
				return
			}
		} else if ref := strings.TrimSpace(r.Header.Get("Referer")); ref != "" {
			parsed, err := url.Parse(ref)
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || !strings.EqualFold(parsed.Host, r.Host) {
				writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "cross-origin referer rejected"})
				return
			}
		}
		next(w, r)
	}
}

func isLoopbackRemote(remoteAddr string) bool {
	host := strings.TrimSpace(remoteAddr)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	return ip != nil && ip.IsLoopback()
}

func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:")
	_, _ = w.Write(indexHTML)
}

func (s *Server) handleState(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.eng.Snapshot())
}

const maxManifestUploadBytes = 2 * 1024 * 1024 // 2 MiB cap for up to 400-team manifests

func (s *Server) handleUploadManifest(w http.ResponseWriter, r *http.Request) {
	if !isLoopbackRemote(r.RemoteAddr) {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"ok":    false,
			"error": "Manifest upload is only permitted from localhost (127.0.0.1 / ::1).",
		})
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxManifestUploadBytes+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "failed to read manifest body"})
		return
	}
	if len(raw) > maxManifestUploadBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"ok": false, "error": "manifest exceeds 2 MiB limit"})
		return
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "empty manifest JSON"})
		return
	}
	m, err := engine.ParseManifestJSON(raw)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if len(m.Teams) == 0 || len(m.Problems) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok":    false,
			"error": "manifest must include at least 1 team and 1 problem",
		})
		return
	}

	if s.eng.Snapshot().Running {
		writeJSON(w, http.StatusConflict, map[string]any{
			"ok":    false,
			"error": "Stop the running load test before loading a new manifest.",
		})
		return
	}

	// Persist validated manifest with 0600 permissions to the server-configured manifest file
	// (or a private temp file when unset) and load back through engine.LoadManifest.
	targetPath := s.manifestPath
	ephemeral := false
	if targetPath == "" {
		tmpDir, mkErr := os.MkdirTemp("", "pxl-icpc-lab-*")
		if mkErr != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "failed to create temp manifest dir"})
			return
		}
		defer os.RemoveAll(tmpDir)
		targetPath = filepath.Join(tmpDir, ".lab-manifest.json")
		ephemeral = true
	}
	if err := engine.SaveManifest(targetPath, m); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	loaded, err := engine.LoadManifest(targetPath)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if err := s.eng.SetManifest(loaded); err != nil {
		if errors.Is(err, engine.ErrEngineRunning) {
			writeJSON(w, http.StatusConflict, map[string]any{
				"ok":    false,
				"error": "Stop the running load test before loading a new manifest.",
			})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           true,
		"persisted":    !ephemeral,
		"contestSlug":  loaded.ContestSlug,
		"targetUrl":    loaded.TargetURL,
		"teamCount":    len(loaded.Teams),
		"problemCount": len(loaded.Problems),
	})
}

func (s *Server) handleArenaControl(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action string `json:"action"`
		Value  any    `json:"value"`
	}
	if err := decodeJSON(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	res, err := s.eng.ApplyArenaControl(ctx, strings.TrimSpace(req.Action), req.Value)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	var cfg engine.LoadConfig
	if err := decodeJSON(r.Body, &cfg); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	applied := s.eng.UpdateConfig(cfg)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "config": applied})
}

func (s *Server) handleStart(w http.ResponseWriter, _ *http.Request) {
	if err := s.eng.Start(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleStop(w http.ResponseWriter, _ *http.Request) {
	s.eng.Stop()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleReset(w http.ResponseWriter, _ *http.Request) {
	s.eng.ResetStats()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleBurst(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind string `json:"kind"`
	}
	if err := decodeJSON(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	count, err := s.eng.TriggerBurst(req.Kind)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "count": count})
}

func (s *Server) handleChaos(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action string `json:"action"`
	}
	if err := decodeJSON(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	if err := s.eng.ApplyChaos(ctx, req.Action); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleScenario(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Preset string `json:"preset"`
	}
	if err := decodeJSON(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	if err := s.eng.ApplyScenario(ctx, req.Preset); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleZombie(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action string            `json:"action"` // start, stop
		Mode   engine.ZombieMode `json:"mode"`   // stalled_heartbeat, poison_pill
	}
	if err := decodeJSON(r.Body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if req.Action == "stop" {
		s.eng.StopZombie()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	if err := s.eng.StartZombie(req.Mode); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func sanitizeHostParam(raw string) (string, error) {
	h := strings.TrimSpace(raw)
	if h == "" {
		return "", nil
	}
	// If user pasted a URL like "http://192.168.1.50:3000", extract just the hostname safely.
	if strings.Contains(h, "://") {
		u, err := url.Parse(h)
		if err != nil || u.Hostname() == "" {
			return "", fmt.Errorf("invalid host %q", raw)
		}
		h = u.Hostname()
	}
	h = strings.Trim(h, "[]")
	if net.ParseIP(h) != nil {
		return h, nil
	}
	if !safeHostnameRe.MatchString(h) {
		return "", fmt.Errorf("invalid host %q: only letters, numbers, dots, and hyphens allowed", raw)
	}
	return h, nil
}

func (s *Server) handleJoinCommands(w http.ResponseWriter, r *http.Request) {
	m := s.eng.Manifest()
	pool := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("pool")))
	if pool != "reference" && pool != "ide" {
		pool = "official"
	}
	viaChaos := r.URL.Query().Get("chaos") == "1" || r.URL.Query().Get("chaos") == "true"

	lanHost, err := sanitizeHostParam(r.URL.Query().Get("host"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if lanHost == "" && m != nil && m.ToxiproxyLanHost != "" {
		if sanitized, sErr := sanitizeHostParam(m.ToxiproxyLanHost); sErr == nil {
			lanHost = sanitized
		}
	}
	if lanHost == "" {
		lanHost = detectLanIP()
	}

	arenaURL := "http://" + net.JoinHostPort(lanHost, "3000")
	casProxyURL := ""
	token := "<WORKER_TOKEN>"

	if m != nil {
		arenaURL = replaceLoopbackHost(m.TargetURL, lanHost)
		if viaChaos {
			arenaURL = "http://" + net.JoinHostPort(lanHost, "18081")
		}
		if m.CasProxyURL != "" {
			casProxyURL = replaceLoopbackHost(m.CasProxyURL, lanHost)
			if viaChaos {
				casProxyURL = "http://" + net.JoinHostPort(lanHost, "18082")
			}
		}
		switch pool {
		case "reference":
			if m.WorkerTokens.Reference != "" {
				token = m.WorkerTokens.Reference
			}
		case "ide":
			if m.WorkerTokens.IDE != "" {
				token = m.WorkerTokens.IDE
			}
		default:
			if m.WorkerTokens.Official != "" {
				token = m.WorkerTokens.Official
			}
		}
	}

	if _, err := safety.ValidateTargetURL(arenaURL, "arena"); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if casProxyURL != "" {
		if _, err := safety.ValidateTargetURL(casProxyURL, "cas-proxy"); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
	}
	if token != "<WORKER_TOKEN>" && !safeTokenRe.MatchString(token) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "manifest worker token contains unsafe characters"})
		return
	}

	// pxl-worker join accepts comma-separated --arenas (preferring CAS proxy first when configured).
	arenasArg := arenaURL
	if casProxyURL != "" {
		arenasArg = casProxyURL + "," + arenaURL
	}
	privFlag := ""
	if pool != "ide" {
		privFlag = " --privileged"
	}

	linuxCmd := fmt.Sprintf(
		"./pxl-worker join --arenas %s --token %s --pool %s --slots 2 --name laptop-worker",
		arenasArg, token, pool,
	)
	windowsCmd := fmt.Sprintf(
		".\\pxl-worker.exe join --arenas %s --token %s --pool %s --slots 2 --name laptop-worker",
		arenasArg, token, pool,
	)
	dockerCmd := fmt.Sprintf(
		"docker run --rm%s --name pxl-lab-worker --memory=2g --cpus=2 ghcr.io/psut-acm-student-chapter/pxl-worker:latest join --arenas %s --token %s --pool %s --slots 2",
		privFlag, arenasArg, token, pool,
	)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"detectedIp":  lanHost,
		"arenaUrl":    arenaURL,
		"casProxyUrl": casProxyURL,
		"pool":        pool,
		"viaChaos":    viaChaos,
		"linuxCmd":    linuxCmd,
		"windowsCmd":  windowsCmd,
		"dockerCmd":   dockerCmd,
	})
}

func (s *Server) handleReportMD(w http.ResponseWriter, _ *http.Request) {
	md := engine.RenderMarkdownReport(s.eng.Snapshot())
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="icpc-lab-report.md"`)
	_, _ = w.Write([]byte(md))
}

func (s *Server) handleReportJSON(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="icpc-lab-report.json"`)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(s.eng.Snapshot())
}

func decodeJSON(body io.Reader, out any) error {
	raw, err := io.ReadAll(io.LimitReader(body, 256*1024))
	if err != nil {
		return err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return fmt.Errorf("empty JSON body")
	}
	return json.Unmarshal(raw, out)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func detectLanIP() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "127.0.0.1"
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			var ip net.IP
			switch v := addr.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			if ip == nil || ip.IsLoopback() {
				continue
			}
			if v4 := ip.To4(); v4 != nil {
				return v4.String()
			}
		}
	}
	return "127.0.0.1"
}

func replaceLoopbackHost(rawURL, lanIP string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	h := strings.ToLower(u.Hostname())
	if h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "arena" || h == "cas-proxy" {
		if port := u.Port(); port != "" {
			u.Host = net.JoinHostPort(lanIP, port)
		} else {
			u.Host = lanIP
		}
	}
	return u.String()
}

package localui

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/doctor"
)

//go:embed ui/index.html
var embeddedIndexHTML string

// Controls hooks Local Web UI actions into the live worker supervisor in main.go.
type Controls struct {
	ApplyConfig      func(cfg WorkerConfig) error
	TriggerRewarm    func()
	TriggerReconnect func()
	SetLocalPaused   func(paused bool)
	RunDoctor        func(casDir string) *doctor.Report
}

// Server serves the loopback-only embedded Local Web UI for zero-CLI worker setup and monitoring (#731).
type Server struct {
	state              *RuntimeState
	controls           Controls
	csrfToken          string
	scriptNonce        string
	indexBytes         []byte
	trustedPairOrigins map[string]string
}

func randomHexToken(nBytes int) string {
	buf := make([]byte, nBytes)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func NewServer(state *RuntimeState, controls Controls) *Server {
	csrf := randomHexToken(24)
	nonce := randomHexToken(16)
	rendered := strings.Replace(embeddedIndexHTML, "__PXL_CSRF_TOKEN__", csrf, 1)
	rendered = strings.Replace(rendered, "__PXL_SCRIPT_NONCE__", nonce, 1)

	// Immutable allowlist of Arena origins that POST /api/setup may contact synchronously
	// during 6-digit pairing (prevents SSRF to arbitrary public hosts or cloud IMDS).
	trusted := map[string]string{
		"https://arena.psutacm.com":     "https://arena.psutacm.com",
		"https://judge.psutacm.com":     "https://judge.psutacm.com",
		"https://dev-arena.psutacm.com": "https://dev-arena.psutacm.com",
		"https://arena-dev.psutacm.com": "https://arena-dev.psutacm.com",
		"http://localhost:3000":         "http://localhost:3000",
		"http://127.0.0.1:3000":         "http://127.0.0.1:3000",
	}
	if state != nil {
		for _, raw := range strings.Split(state.ConfigCopy().Arenas, ",") {
			if valid, err := client.ValidateArenaURL(raw); err == nil {
				trusted[strings.ToLower(valid)] = valid
			}
		}
	}

	return &Server{
		state:              state,
		controls:           controls,
		csrfToken:          csrf,
		scriptNonce:        nonce,
		indexBytes:         []byte(rendered),
		trustedPairOrigins: trusted,
	}
}

func isAllowedPairOrigin(raw string, preconfigured map[string]string) (string, bool) {
	valid, err := client.ValidateArenaURL(raw)
	if err != nil {
		return "", false
	}
	lower := strings.ToLower(valid)
	if pre, ok := preconfigured[lower]; ok {
		return pre, true
	}
	u, err := url.Parse(valid)
	if err != nil {
		return "", false
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "" {
		return "", false
	}
	// Official PSUT ACM domains over HTTPS
	if u.Scheme == "https" && (host == "psutacm.com" || strings.HasSuffix(host, ".psutacm.com")) {
		return valid, true
	}
	// Local/LAN mDNS & internal suffixes
	if strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".lan") || host == "localhost" {
		return valid, true
	}
	// Direct IP: allow loopback and RFC1918 private IPs, explicitly block link-local/IMDS (169.254.0.0/16, fd00:ec2::254) and unspecified
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
			return "", false
		}
		if awsIPv6IMDS != nil && ip.Equal(awsIPv6IMDS) {
			return "", false
		}
		if ip.IsLoopback() || ip.IsPrivate() {
			return valid, true
		}
	}
	return "", false
}

var awsIPv6IMDS = net.ParseIP("fd00:ec2::254")

func (s *Server) CSRFToken() string {
	return s.csrfToken
}

func isLoopbackHostHeader(rawHost string) bool {
	h := strings.TrimSpace(rawHost)
	if h == "" {
		return false
	}
	host := h
	if parsedHost, _, err := netSplitHostPortSafe(h); err == nil {
		host = parsedHost
	}
	host = strings.ToLower(strings.Trim(host, "[]"))
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func netSplitHostPortSafe(hostport string) (string, string, error) {
	if strings.HasPrefix(hostport, "[") {
		if end := strings.IndexByte(hostport, ']'); end > 0 {
			if end+1 < len(hostport) && hostport[end+1] == ':' {
				return hostport[1:end], hostport[end+2:], nil
			}
			return hostport[1:end], "", nil
		}
	}
	if idx := strings.LastIndexByte(hostport, ':'); idx > 0 && strings.Count(hostport, ":") == 1 {
		return hostport[:idx], hostport[idx+1:], nil
	}
	return hostport, "", nil
}

func (s *Server) snapshotWithFlags() StatusSnapshot {
	snap := s.state.Snapshot()
	snap.ReadOnlyConfig = s.controls.ApplyConfig == nil
	return snap
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", s.handleIndex)
	mux.HandleFunc("/api/status", s.handleStatus)
	mux.HandleFunc("/api/setup", s.handleSetup)
	mux.HandleFunc("/api/action", s.handleAction)
	mux.HandleFunc("/api/doctor", s.handleDoctor)

	// Reject DNS rebinding attacks by enforcing a strictly loopback Host header on ALL routes.
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHostHeader(r.Host) {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set(
		"Content-Security-Policy",
		"default-src 'self'; script-src 'nonce-"+s.scriptNonce+"'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'",
	)
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	_, _ = w.Write(s.indexBytes)
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "GET required"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"status": s.snapshotWithFlags(),
	})
}

func (s *Server) verifyMutationGuard(r *http.Request) error {
	if r.Method != http.MethodPost {
		return errors.New("POST required")
	}
	if sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site"))); sfs != "" && sfs != "same-origin" && sfs != "none" {
		return errors.New("cross-site request blocked")
	}
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || u.Scheme != "http" || !strings.EqualFold(u.Host, r.Host) {
			return errors.New("origin mismatch blocked")
		}
	}
	got := strings.TrimSpace(r.Header.Get("X-PXL-CSRF"))
	if subtle.ConstantTimeCompare([]byte(got), []byte(s.csrfToken)) != 1 {
		return errors.New("missing or invalid CSRF token")
	}
	return nil
}

type setupRequest struct {
	Arenas        string  `json:"arenas"`
	Name          string  `json:"name"`
	Pool          string  `json:"pool"`
	Slots         int     `json:"slots"`
	CasDir        string  `json:"casDir"`
	CasMaxGB      int     `json:"casMaxGb"`
	Isolation     string  `json:"isolation"`
	AuthMode      string  `json:"authMode"` // "pair" | "token" | "keep"
	PairingCode   string  `json:"pairingCode"`
	Token         string  `json:"token"`
	PeerSite      *string `json:"peerSite"`
	PeerListen    *string `json:"peerListen"`
	PeerAdvertise *string `json:"peerAdvertise"`
}

func (s *Server) handleSetup(w http.ResponseWriter, r *http.Request) {
	if err := s.verifyMutationGuard(r); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if s.controls.ApplyConfig == nil {
		writeJSON(w, http.StatusConflict, map[string]any{
			"ok":    false,
			"error": "Read-only status dashboard in CLI join mode. Edit CLI flags/env or launch `pxl-worker ui` to edit settings.",
		})
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 32*1024))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "could not read request body"})
		return
	}
	var req setupRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid JSON payload"})
		return
	}

	cur := s.state.ConfigCopy()
	next := cur

	if a := strings.TrimSpace(req.Arenas); a != "" {
		next.Arenas = a
	}
	rawEndpoints := strings.Split(next.Arenas, ",")
	cleanEndpoints := make([]string, 0, len(rawEndpoints))
	for _, ep := range rawEndpoints {
		trimmed := strings.TrimSpace(ep)
		if trimmed == "" {
			continue
		}
		validEp, err := client.ValidateArenaURL(trimmed)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		cleanEndpoints = append(cleanEndpoints, validEp)
	}
	if len(cleanEndpoints) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "At least one valid Arena URL (https://...) is required."})
		return
	}
	next.Arenas = strings.Join(cleanEndpoints, ",")

	if n := strings.TrimSpace(req.Name); n != "" {
		next.Name = n
	}
	if p := strings.TrimSpace(req.Pool); p != "" {
		switch p {
		case "reference", "official", "ide", "emergency":
			next.Pool = p
		default:
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid pool. Choose official, reference, ide, or emergency."})
			return
		}
	}
	if req.Slots > 0 {
		next.Slots = min(32, max(1, req.Slots))
	}
	if d := strings.TrimSpace(req.CasDir); d != "" {
		next.CasDir = d
	}
	if req.CasMaxGB > 0 {
		next.CasMaxGB = min(1024, max(1, req.CasMaxGB))
	}
	if iso := strings.TrimSpace(req.Isolation); iso != "" {
		switch iso {
		case "auto", "isolate", "process":
			next.Isolation = iso
		default:
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid isolation mode."})
			return
		}
	}
	// Preserve existing LAN peer-mesh settings unless explicitly supplied in the payload.
	if req.PeerSite != nil {
		next.PeerSite = strings.TrimSpace(*req.PeerSite)
	}
	if req.PeerListen != nil {
		next.PeerListen = strings.TrimSpace(*req.PeerListen)
	}
	if req.PeerAdvertise != nil {
		next.PeerAdvertise = strings.TrimSpace(*req.PeerAdvertise)
	}

	mode := strings.TrimSpace(req.AuthMode)
	if mode == "" {
		if strings.TrimSpace(req.PairingCode) != "" {
			mode = "pair"
		} else if strings.TrimSpace(req.Token) != "" {
			mode = "token"
		} else {
			mode = "keep"
		}
	}

	switch mode {
	case "pair":
		code := strings.TrimSpace(req.PairingCode)
		if code == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Enter the 6-digit pairing code from Arena Admin Studio."})
			return
		}
		trustedOrigin, ok := isAllowedPairOrigin(cleanEndpoints[0], s.trustedPairOrigins)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]any{
				"ok":    false,
				"error": "Pairing codes can only be redeemed against *.psutacm.com (HTTPS), *.local/*.lan, localhost, RFC1918 LAN IPs, or URLs pre-configured in PXL_ARENAS.",
			})
			return
		}
		pairCtx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		// Only override the Admin's chosen worker name when the operator explicitly typed one.
		paired, err := client.PairWithCode(pairCtx, trustedOrigin, code, strings.TrimSpace(req.Name))
		cancel()
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		next.Token = paired.Token
		if paired.Name != "" {
			next.Name = paired.Name
		}
		if paired.Pool != "" {
			next.Pool = paired.Pool
		}
		if paired.Slots > 0 {
			next.Slots = paired.Slots
		}
	case "token":
		tok := strings.TrimSpace(req.Token)
		if tok == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Paste a valid pxl_wrk_... worker token."})
			return
		}
		next.Token = tok
	case "keep":
		if strings.TrimSpace(next.Token) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Provide a 6-digit pairing code or a worker token to connect."})
			return
		}
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Unsupported authMode."})
		return
	}

	next.HasToken = next.Token != ""
	if err := s.controls.ApplyConfig(next); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": "Configuration saved (0600) and worker reconnecting.",
		"status":  s.snapshotWithFlags(),
	})
}

func (s *Server) handleAction(w http.ResponseWriter, r *http.Request) {
	if err := s.verifyMutationGuard(r); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 4*1024))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "could not read body"})
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid JSON"})
		return
	}

	switch req.Action {
	case "pause":
		if s.controls.SetLocalPaused != nil {
			s.controls.SetLocalPaused(true)
		} else {
			s.state.SetLocalPaused(true)
		}
		s.state.AddEvent("warn", "Worker paused (draining)", "No new jobs will be claimed until resumed.", 0)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Paused claiming new jobs (draining in-flight work).", "status": s.snapshotWithFlags()})
	case "resume":
		if s.controls.SetLocalPaused != nil {
			s.controls.SetLocalPaused(false)
		} else {
			s.state.SetLocalPaused(false)
		}
		s.state.AddEvent("ok", "Worker resumed", "Claiming jobs normally.", 0)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Worker resumed.", "status": s.snapshotWithFlags()})
	case "rewarm":
		if s.controls.TriggerRewarm != nil {
			s.controls.TriggerRewarm()
		}
		s.state.AddEvent("info", "Manual pre-warm requested", "Syncing CAS, custom checkers, and C++ PCH.", 0)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Background pre-warm triggered.", "status": s.snapshotWithFlags()})
	case "reconnect":
		if s.controls.TriggerReconnect == nil {
			writeJSON(w, http.StatusConflict, map[string]any{
				"ok":    false,
				"error": "Reconnect is managed by CLI flags in join mode; restart the process or use `pxl-worker ui`.",
			})
			return
		}
		s.controls.TriggerReconnect()
		s.state.AddEvent("info", "Reconnect triggered", "Restarting Arena connection.", 0)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Reconnecting to Arena…", "status": s.snapshotWithFlags()})
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "unknown action"})
	}
}

func (s *Server) handleDoctor(w http.ResponseWriter, r *http.Request) {
	if err := s.verifyMutationGuard(r); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	cfg := s.state.ConfigCopy()
	var rep *doctor.Report
	if s.controls.RunDoctor != nil {
		rep = s.controls.RunDoctor(cfg.CasDir)
	} else {
		r2 := doctor.Run(cfg.CasDir)
		rep = &r2
	}
	s.state.SetDoctor(rep)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"doctor": rep,
		"status": s.snapshotWithFlags(),
	})
}

func writeJSON(w http.ResponseWriter, code int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(payload)
}

// OpenBrowser opens url in the host OS default browser (best-effort, non-blocking).
func OpenBrowser(targetURL string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL)
	case "darwin":
		cmd = exec.Command("open", targetURL)
	default:
		cmd = exec.Command("xdg-open", targetURL)
	}
	_ = cmd.Start()
}

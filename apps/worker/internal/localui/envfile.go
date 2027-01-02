package localui

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

// WorkerConfig holds the persisted non-runtime worker configuration loaded from / saved to pxl-worker.env.
// Token is intentionally tagged `json:"-"` so it can NEVER be serialized back to the browser.
type WorkerConfig struct {
	Arenas        string `json:"arenas"`
	Token         string `json:"-"`
	HasToken      bool   `json:"hasToken"`
	Name          string `json:"name"`
	Pool          string `json:"pool"`
	Slots         int    `json:"slots"`
	CasDir        string `json:"casDir"`
	CasMaxGB      int    `json:"casMaxGb"`
	Isolation     string `json:"isolation"`
	PeerSite      string `json:"peerSite,omitempty"`
	PeerListen    string `json:"peerListen,omitempty"`
	PeerAdvertise string `json:"peerAdvertise,omitempty"`
}

func DefaultWorkerConfig(defaultCasDir string) WorkerConfig {
	host, _ := os.Hostname()
	if strings.TrimSpace(host) == "" {
		host = "pxl-worker"
	}
	slots := runtime.NumCPU() / 2
	if slots < 1 {
		slots = 1
	}
	if slots > 32 {
		slots = 32
	}
	return WorkerConfig{
		Arenas:    "https://arena.psutacm.com",
		Name:      host,
		Pool:      "official",
		Slots:     slots,
		CasDir:    defaultCasDir,
		CasMaxGB:  4,
		Isolation: "auto",
	}
}

// ValidateLoopbackAddr verifies that listenAddr binds strictly to loopback (127.0.0.1, ::1, or localhost)
// so the worker Local Web UI is never accidentally exposed to campus LAN or WAN (#731).
func ValidateLoopbackAddr(listenAddr string) error {
	host, port, err := net.SplitHostPort(strings.TrimSpace(listenAddr))
	if err != nil {
		return fmt.Errorf("invalid --ui-listen address %q: %w", listenAddr, err)
	}
	p, err := strconv.Atoi(port)
	if err != nil || p < 0 || p > 65535 {
		return fmt.Errorf("invalid port in %q", listenAddr)
	}
	lower := strings.ToLower(strings.TrimSpace(host))
	if lower == "localhost" {
		return nil
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("local UI must bind to loopback (127.0.0.1 or ::1), refusing %q", listenAddr)
	}
	return nil
}

func sanitizeEnvValue(val string) (string, error) {
	if strings.ContainsAny(val, "\r\n\x00`$;\"") {
		return "", errors.New("configuration values must not contain control characters, double quotes, or shell metacharacters")
	}
	return strings.TrimSpace(val), nil
}

// LoadEnvFile reads key=value pairs from a pxl-worker.env file into base config.
// Missing files are treated gracefully (returns base unchanged and nil error).
func LoadEnvFile(path string, base WorkerConfig) (WorkerConfig, error) {
	cfg := base
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			cfg.HasToken = strings.TrimSpace(cfg.Token) != ""
			return cfg, nil
		}
		return cfg, err
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		eq := strings.IndexByte(line, '=')
		if eq <= 0 {
			continue
		}
		k := strings.TrimSpace(line[:eq])
		v := strings.TrimSpace(line[eq+1:])
		if len(v) >= 2 && ((v[0] == '"' && v[len(v)-1] == '"') || (v[0] == '\'' && v[len(v)-1] == '\'')) {
			v = v[1 : len(v)-1]
		}
		switch k {
		case "PXL_ARENAS":
			if v != "" {
				cfg.Arenas = v
			}
		case "PXL_WORKER_TOKEN":
			if v != "" {
				cfg.Token = v
			}
		case "PXL_WORKER_NAME":
			if v != "" {
				cfg.Name = v
			}
		case "PXL_WORKER_POOL":
			if v != "" {
				cfg.Pool = v
			}
		case "PXL_WORKER_SLOTS":
			if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 32 {
				cfg.Slots = n
			}
		case "PXL_CAS_DIR":
			if v != "" {
				cfg.CasDir = v
			}
		case "PXL_CAS_MAX_GB":
			if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 1024 {
				cfg.CasMaxGB = n
			}
		case "PXL_ISOLATION":
			if v != "" {
				cfg.Isolation = v
			}
		case "PXL_PEER_SITE":
			cfg.PeerSite = v
		case "PXL_PEER_LISTEN":
			cfg.PeerListen = v
		case "PXL_PEER_ADVERTISE":
			cfg.PeerAdvertise = v
		}
	}
	if err := sc.Err(); err != nil {
		return cfg, err
	}
	cfg.HasToken = strings.TrimSpace(cfg.Token) != ""
	return cfg, nil
}

// SaveEnvFile atomically writes pxl-worker.env with strict 0600 permissions so the worker token
// is readable only by the owning user.
func SaveEnvFile(path string, cfg WorkerConfig) error {
	arenas, err := sanitizeEnvValue(cfg.Arenas)
	if err != nil {
		return err
	}
	token, err := sanitizeEnvValue(cfg.Token)
	if err != nil {
		return err
	}
	name, err := sanitizeEnvValue(cfg.Name)
	if err != nil {
		return err
	}
	pool, err := sanitizeEnvValue(cfg.Pool)
	if err != nil {
		return err
	}
	casDir, err := sanitizeEnvValue(cfg.CasDir)
	if err != nil {
		return err
	}
	iso, err := sanitizeEnvValue(cfg.Isolation)
	if err != nil {
		return err
	}
	peerSite, err := sanitizeEnvValue(cfg.PeerSite)
	if err != nil {
		return err
	}
	peerListen, err := sanitizeEnvValue(cfg.PeerListen)
	if err != nil {
		return err
	}
	peerAdvertise, err := sanitizeEnvValue(cfg.PeerAdvertise)
	if err != nil {
		return err
	}

	if cfg.Slots < 1 {
		cfg.Slots = 1
	}
	if cfg.Slots > 32 {
		cfg.Slots = 32
	}
	if cfg.CasMaxGB < 1 {
		cfg.CasMaxGB = 4
	}
	if cfg.CasMaxGB > 1024 {
		cfg.CasMaxGB = 1024
	}

	formatEnvValue := func(v string) string {
		if strings.ContainsAny(v, "' \t") {
			return `"` + v + `"`
		}
		return v
	}

	var b strings.Builder
	b.WriteString("# PXL Judge Worker configuration (managed by pxl-worker Local Web UI)\n")
	fmt.Fprintf(&b, "PXL_ARENAS=%s\n", formatEnvValue(arenas))
	if token != "" {
		fmt.Fprintf(&b, "PXL_WORKER_TOKEN=%s\n", formatEnvValue(token))
	}
	if name != "" {
		fmt.Fprintf(&b, "PXL_WORKER_NAME=%s\n", formatEnvValue(name))
	}
	if pool != "" {
		fmt.Fprintf(&b, "PXL_WORKER_POOL=%s\n", pool)
	}
	fmt.Fprintf(&b, "PXL_WORKER_SLOTS=%d\n", cfg.Slots)
	if casDir != "" {
		fmt.Fprintf(&b, "PXL_CAS_DIR=%s\n", formatEnvValue(casDir))
	}
	fmt.Fprintf(&b, "PXL_CAS_MAX_GB=%d\n", cfg.CasMaxGB)
	if iso != "" {
		fmt.Fprintf(&b, "PXL_ISOLATION=%s\n", iso)
	}
	if peerSite != "" {
		fmt.Fprintf(&b, "PXL_PEER_SITE=%s\n", formatEnvValue(peerSite))
	}
	if peerListen != "" {
		fmt.Fprintf(&b, "PXL_PEER_LISTEN=%s\n", formatEnvValue(peerListen))
	}
	if peerAdvertise != "" {
		fmt.Fprintf(&b, "PXL_PEER_ADVERTISE=%s\n", formatEnvValue(peerAdvertise))
	}

	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create env directory: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".pxl-worker-env-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp env file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.WriteString(b.String()); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

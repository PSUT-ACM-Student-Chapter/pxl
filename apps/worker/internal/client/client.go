package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	ErrStaleEpoch      = errors.New("stale attempt_epoch or revoked lease")
	ErrPermanentReject = errors.New("permanent non-retryable result rejection")
	ErrBatchTooLarge   = errors.New("cas batch exceeds server byte cap (413)")
)

// MultiArenaClient speaks outbound HTTPS to one or more Arena nodes (e.g. LAN + Cloud1 + Cloud2),
// automatically preferring the active healthy endpoint and failing over in <1s on outage.
type MultiArenaClient struct {
	endpoints []string
	token     string
	http      *http.Client

	mu        sync.Mutex
	activeIdx int
	lastRTTMs int64
}

func New(endpoints []string, token string) (*MultiArenaClient, error) {
	var clean []string
	for _, ep := range endpoints {
		trimmed := strings.TrimRight(strings.TrimSpace(ep), "/")
		if trimmed != "" {
			clean = append(clean, trimmed)
		}
	}
	if len(clean) == 0 {
		return nil, errors.New("at least one Arena endpoint URL is required")
	}
	if strings.TrimSpace(token) == "" {
		return nil, errors.New("worker bearer token is required")
	}
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   2 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          64,
		MaxIdleConnsPerHost:   32,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   3 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		ResponseHeaderTimeout: 25 * time.Second,
	}
	return &MultiArenaClient{
		endpoints: clean,
		token:     strings.TrimSpace(token),
		http: &http.Client{
			Timeout:   30 * time.Second,
			Transport: transport,
		},
	}, nil
}

// ActiveEndpoint returns the currently selected Arena base URL.
func (c *MultiArenaClient) ActiveEndpoint() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.endpoints) == 0 {
		return ""
	}
	return c.endpoints[c.activeIdx]
}

// Endpoints returns a copy of all configured Arena failover base URLs.
func (c *MultiArenaClient) Endpoints() []string {
	out := make([]string, len(c.endpoints))
	copy(out, c.endpoints)
	return out
}

// LastRTTMs returns the most recent HTTP round-trip latency to Arena in milliseconds.
func (c *MultiArenaClient) LastRTTMs() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.lastRTTMs
}

type PeerInfo struct {
	WorkerID     string   `json:"workerId"`
	PeerURL      string   `json:"peerUrl"`
	PeerSite     string   `json:"peerSite,omitempty"`
	WarmProblems []string `json:"warmProblems,omitempty"`
}

type PeerAuthTokens struct {
	Current  string `json:"current"`
	Previous string `json:"previous"`
}

type WarmthTelemetry struct {
	WarmProblemCount int    `json:"warmProblemCount"`
	TotalProblems    int    `json:"totalProblems"`
	CheckersReady    int    `json:"checkersReady"`
	CheckersTotal    int    `json:"checkersTotal"`
	PCHReady         bool   `json:"pchReady"`
	CASUsedMb        int    `json:"casUsedMb"`
	CASMaxMb         int    `json:"casMaxMb"`
	PrewarmState     string `json:"prewarmState,omitempty"`
}

type RegisterRequest struct {
	Name          string           `json:"name,omitempty"`
	Pool          string           `json:"pool,omitempty"`
	Arch          string           `json:"arch,omitempty"`
	IsolationMode string           `json:"isolationMode,omitempty"`
	CPUScaleMilli int              `json:"cpuScaleMilli,omitempty"`
	Slots         int              `json:"slots,omitempty"`
	WarmProblems  []string         `json:"warmProblems,omitempty"`
	PeerURL       string           `json:"peerUrl,omitempty"`
	PeerSite      string           `json:"peerSite,omitempty"`
	Warmth        *WarmthTelemetry `json:"warmth,omitempty"`
}

type RegisterResponse struct {
	OK     bool `json:"ok"`
	Worker struct {
		WorkerID      string `json:"workerId"`
		Pool          string `json:"pool"`
		Status        string `json:"status"`
		CPUScaleMilli int    `json:"cpuScaleMilli"`
		LeaseTtlMs    int    `json:"leaseTtlMs"`
	} `json:"worker"`
	Peers          []PeerInfo      `json:"peers,omitempty"`
	PeerAuthTokens *PeerAuthTokens `json:"peerAuthTokens,omitempty"`
	Error          string          `json:"error,omitempty"`
}

type ClaimRequest struct {
	WarmProblems []string         `json:"warmProblems,omitempty"`
	WaitMs       int              `json:"waitMs,omitempty"`
	MaxJobs      int              `json:"maxJobs,omitempty"`
	Warmth       *WarmthTelemetry `json:"warmth,omitempty"`
}

type ClaimedJob struct {
	JobID            string                 `json:"jobId"`
	Kind             string                 `json:"kind"`
	AttemptEpoch     int                    `json:"attemptEpoch"`
	ContestID        string                 `json:"contestId"`
	SubmissionID     string                 `json:"submissionId"`
	ProblemID        string                 `json:"problemId"`
	Priority         int                    `json:"priority"`
	RequiredPool     string                 `json:"requiredPool"`
	LeaseTtlMs       int                    `json:"leaseTtlMs"`
	HardDeadlineAt   string                 `json:"hardDeadlineAtIso"`
	Payload          map[string]any         `json:"payload"`
	SourceCode       string                 `json:"sourceCode,omitempty"`
	ManifestJSON     map[string]any         `json:"manifestJson,omitempty"`
	QueuedDepth      int                    `json:"queuedDepth"`
}

type ClaimResponse struct {
	OK           bool          `json:"ok"`
	WorkerStatus string        `json:"workerStatus"`
	Job          *ClaimedJob   `json:"job"`
	Jobs         []*ClaimedJob `json:"jobs,omitempty"`
	PrewarmHash  string        `json:"prewarmHash,omitempty"`
	Error        string        `json:"error,omitempty"`
}

// ClaimedJobs returns all jobs claimed in this response, remaining backward-compatible with older
// Arena servers that only populate the singular `job` field.
func (r *ClaimResponse) ClaimedJobs() []*ClaimedJob {
	if r == nil {
		return nil
	}
	if len(r.Jobs) > 0 {
		out := make([]*ClaimedJob, 0, len(r.Jobs))
		for _, j := range r.Jobs {
			if j != nil {
				out = append(out, j)
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	if r.Job != nil {
		return []*ClaimedJob{r.Job}
	}
	return nil
}

type HeartbeatRequest struct {
	JobID         string `json:"jobId"`
	AttemptEpoch  int    `json:"attemptEpoch"`
	Stage         string `json:"stage"`
	ProgressIndex int    `json:"progressIndex"`
	TotalCases    int    `json:"totalCases,omitempty"`
}

type RunCaseResult struct {
	Ordinal        int    `json:"ordinal"`
	Name           string `json:"name"`
	Verdict        string `json:"verdict"`
	CPUMs          int    `json:"cpuMs"`
	WallMs         int    `json:"wallMs,omitempty"`
	MemoryKb       int    `json:"memoryKb,omitempty"`
	CheckerMessage string `json:"checkerMessage,omitempty"`
}

type IdeRunItem struct {
	Stdout    string `json:"stdout"`
	Stderr    string `json:"stderr"`
	ExitCode  int    `json:"exitCode"`
	Ms        int    `json:"ms"`
	Verdict   string `json:"verdict"`
	Truncated bool   `json:"truncated"`
}

type IdeJobResult struct {
	CompileOutput string       `json:"compileOutput"`
	CompileError  bool         `json:"compileError"`
	Runs          []IdeRunItem `json:"runs"`
	Error         string       `json:"error,omitempty"`
}

type PreviewResult struct {
	NewVerdict     string `json:"newVerdict"`
	RunTimeMs      int    `json:"runTimeMs,omitempty"`
	MemoryKb       int    `json:"memoryKb,omitempty"`
	CheckerMessage string `json:"checkerMessage,omitempty"`
}

type ResultRequest struct {
	JobID         string          `json:"jobId"`
	AttemptEpoch  int             `json:"attemptEpoch"`
	Verdict       string          `json:"verdict"`
	RawCPUMs      int             `json:"rawCpuMs,omitempty"`
	MaxMemoryKb   int             `json:"maxMemoryKb,omitempty"`
	ToolchainHash string          `json:"toolchainHash,omitempty"`
	CompileOutput string          `json:"compileOutput,omitempty"`
	Runs          []RunCaseResult `json:"runs,omitempty"`
	InternalError string          `json:"internalError,omitempty"`
	IdeResult     *IdeJobResult   `json:"ideResult,omitempty"`
	PreviewResult *PreviewResult  `json:"previewResult,omitempty"`
}

func (c *MultiArenaClient) Register(ctx context.Context, req RegisterRequest) (*RegisterResponse, error) {
	var out RegisterResponse
	status, err := c.postJSON(ctx, "/api/judge-workers/register", req, &out)
	if err != nil {
		return nil, err
	}
	if status >= 400 || !out.OK {
		return nil, fmt.Errorf("register failed (%d): %s", status, out.Error)
	}
	return &out, nil
}

func (c *MultiArenaClient) Claim(ctx context.Context, req ClaimRequest) (*ClaimResponse, error) {
	var out ClaimResponse
	status, err := c.postJSON(ctx, "/api/judge-workers/claim", req, &out)
	if err != nil {
		return nil, err
	}
	if status >= 400 || !out.OK {
		return nil, fmt.Errorf("claim failed (%d): %s", status, out.Error)
	}
	return &out, nil
}

func (c *MultiArenaClient) Heartbeat(ctx context.Context, req HeartbeatRequest) error {
	var out struct {
		OK    bool   `json:"ok"`
		Stale bool   `json:"stale"`
		Error string `json:"error"`
	}
	status, err := c.postJSON(ctx, "/api/judge-workers/heartbeat", req, &out)
	if err != nil {
		return err
	}
	if status == http.StatusConflict || out.Stale {
		return ErrStaleEpoch
	}
	if status >= 400 || !out.OK {
		return fmt.Errorf("heartbeat failed (%d): %s", status, out.Error)
	}
	return nil
}

func (c *MultiArenaClient) PostResult(ctx context.Context, req ResultRequest) (string, error) {
	var out struct {
		OK     bool   `json:"ok"`
		Stale  bool   `json:"stale"`
		Status string `json:"status"`
		Error  string `json:"error"`
	}
	status, err := c.postJSON(ctx, "/api/judge-workers/result", req, &out)
	if err != nil {
		return "", err
	}
	if status == http.StatusConflict || out.Stale {
		return "", ErrStaleEpoch
	}
	if status == http.StatusRequestEntityTooLarge ||
		((status == http.StatusBadRequest || status == http.StatusUnprocessableEntity) && out.Error != "") {
		return "", fmt.Errorf("%w (%d): %s", ErrPermanentReject, status, out.Error)
	}
	if status >= 400 || !out.OK {
		return "", fmt.Errorf("post result failed (%d): %s", status, out.Error)
	}
	return out.Status, nil
}

// preferredCasCompressionForEndpoint selects "none" on plain HTTP loopback/RFC1918 LAN endpoints
// (such as campus cas-proxy over 1 Gbps Ethernet, where gzip CPU is slower than wire speed) and "gzip" on WAN.
func preferredCasCompressionForEndpoint(endpoint string) string {
	if isLanPlainHTTP(endpoint) {
		return "none"
	}
	return "gzip"
}

func isLanPlainHTTP(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "http" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".lan") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && (ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast())
}

func casEncodingFromHeaders(h http.Header) string {
	enc := h.Get("X-Pxl-Cas-Compression")
	if enc == "" {
		enc = h.Get("X-Cas-Encoding")
	}
	if enc == "" {
		enc = h.Get("Content-Encoding")
	}
	return enc
}

// StreamCasBatch downloads missing CAS objects and streams resp.Body directly into unpack
// without buffering the entire batch payload in RAM.
func (c *MultiArenaClient) StreamCasBatch(
	ctx context.Context,
	contestID string,
	hashes []string,
	unpack func(r io.Reader, encoding string) (int, error),
) (int, error) {
	resp, err := c.doFailoverDynamic(ctx, http.MethodPost, "/api/cas/fetch-batch", func(ep string) ([]byte, error) {
		return json.Marshal(map[string]any{
			"contestId":   contestID,
			"hashes":      hashes,
			"compression": preferredCasCompressionForEndpoint(ep),
		})
	}, map[string]string{
		"Accept-Encoding": "identity",
	})
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusRequestEntityTooLarge {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return 0, fmt.Errorf("%w: %s", ErrBatchTooLarge, strings.TrimSpace(string(msg)))
	}
	if resp.StatusCode >= 400 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return 0, fmt.Errorf("cas fetch-batch (%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	const maxPackBytes = 64 * 1024 * 1024
	return unpack(io.LimitReader(resp.Body, maxPackBytes+1), casEncodingFromHeaders(resp.Header))
}

type PrewarmTarget struct {
	ContestID      string   `json:"contestId"`
	ProblemID      string   `json:"problemId"`
	Letter         string   `json:"letter"`
	ManifestSha256 string   `json:"manifestSha256"`
	OrderedHashes  []string `json:"orderedHashes"`
}

type PrewarmResponse struct {
	OK                    bool            `json:"ok"`
	PrewarmRequestedAtIso string          `json:"prewarmRequestedAtIso,omitempty"`
	Targets               []PrewarmTarget `json:"targets"`
	Peers                 []PeerInfo      `json:"peers,omitempty"`
	PeerAuthTokens        *PeerAuthTokens `json:"peerAuthTokens,omitempty"`
	Error                 string          `json:"error,omitempty"`
}

// FetchPrewarmTargets asks Arena for active/scheduled contest problem manifests within this worker's scope,
// optionally re-advertising this worker's LAN P2P CAS URL and site tag so Arena restarts self-heal the peer mesh.
func (c *MultiArenaClient) FetchPrewarmTargets(ctx context.Context, peerURL, peerSite string) (*PrewarmResponse, error) {
	headers := make(map[string]string, 2)
	if u := strings.TrimSpace(peerURL); u != "" {
		headers["X-Pxl-Peer-Url"] = u
	}
	if s := strings.TrimSpace(peerSite); s != "" {
		headers["X-Pxl-Peer-Site"] = s
	}
	if len(headers) == 0 {
		headers = nil
	}
	resp, err := c.doFailover(ctx, http.MethodGet, "/api/judge-workers/prewarm", nil, headers)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}
	var out PrewarmResponse
	if len(body) > 0 {
		_ = json.Unmarshal(body, &out)
	}
	if resp.StatusCode >= 400 || !out.OK {
		return nil, fmt.Errorf("prewarm targets failed (%d): %s", resp.StatusCode, out.Error)
	}
	return &out, nil
}

func buildManifestPackPayload(contestID, manifestSha256, haveBitsetBase64, endpoint string) ([]byte, error) {
	reqPayload := map[string]any{
		"contestId":      contestID,
		"manifestSha256": manifestSha256,
		"compression":    preferredCasCompressionForEndpoint(endpoint),
	}
	if haveBitsetBase64 != "" {
		reqPayload["haveBitsetBase64"] = haveBitsetBase64
	}
	return json.Marshal(reqPayload)
}

// FetchManifestPack performs a single-round-trip (or chunked) bitset CAS sync for one problem manifest.
// Returns status 204 (and empty body) when the worker already holds every blob.
func (c *MultiArenaClient) FetchManifestPack(
	ctx context.Context,
	contestID string,
	manifestSha256 string,
	haveBitsetBase64 string,
) ([]byte, string, int, error) {
	var body []byte
	var enc string
	_, _, status, err := c.StreamManifestPack(ctx, contestID, manifestSha256, haveBitsetBase64, func(r io.Reader, encoding string) (int, error) {
		const maxPackBytes = 64 * 1024 * 1024
		b, readErr := io.ReadAll(r)
		if readErr != nil {
			return 0, readErr
		}
		if len(b) > maxPackBytes {
			return 0, errors.New("cas manifest-pack response exceeded 64 MiB safety limit")
		}
		body = b
		enc = encoding
		return 0, nil
	})
	return body, enc, status, err
}

// StreamManifestPack performs a single-round-trip (or chunked) bitset CAS sync and streams resp.Body
// directly into unpack without buffering up to 64 MiB in RAM. Returns (stored, remaining, status, err).
func (c *MultiArenaClient) StreamManifestPack(
	ctx context.Context,
	contestID string,
	manifestSha256 string,
	haveBitsetBase64 string,
	unpack func(r io.Reader, encoding string) (int, error),
) (int, int, int, error) {
	resp, err := c.doFailoverDynamic(ctx, http.MethodPost, "/api/cas/manifest-pack", func(ep string) ([]byte, error) {
		return buildManifestPackPayload(contestID, manifestSha256, haveBitsetBase64, ep)
	}, map[string]string{
		"Accept-Encoding": "identity",
	})
	if err != nil {
		return 0, 0, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNoContent {
		return 0, 0, http.StatusNoContent, nil
	}
	if resp.StatusCode >= 400 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return 0, 0, resp.StatusCode, fmt.Errorf("cas manifest-pack (%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	remaining := 0
	if remHdr := strings.TrimSpace(resp.Header.Get("X-Pxl-Cas-Remaining")); remHdr != "" {
		if v, pErr := strconv.Atoi(remHdr); pErr == nil && v > 0 {
			remaining = v
		}
	}
	const maxPackBytes = 64 * 1024 * 1024
	stored, err := unpack(io.LimitReader(resp.Body, maxPackBytes+1), casEncodingFromHeaders(resp.Header))
	return stored, remaining, resp.StatusCode, err
}

func (c *MultiArenaClient) postJSON(ctx context.Context, path string, reqBody any, dst any) (int, error) {
	raw, err := json.Marshal(reqBody)
	if err != nil {
		return 0, err
	}
	resp, err := c.doFailover(ctx, http.MethodPost, path, raw, nil)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return resp.StatusCode, err
	}
	if len(body) > 0 && dst != nil {
		_ = json.Unmarshal(body, dst)
	}
	return resp.StatusCode, nil
}

func (c *MultiArenaClient) doFailover(ctx context.Context, method, path string, body []byte, extraHeaders map[string]string) (*http.Response, error) {
	if body == nil {
		return c.doFailoverDynamic(ctx, method, path, nil, extraHeaders)
	}
	return c.doFailoverDynamic(ctx, method, path, func(string) ([]byte, error) {
		return body, nil
	}, extraHeaders)
}

func (c *MultiArenaClient) doFailoverDynamic(
	ctx context.Context,
	method, path string,
	buildBody func(endpoint string) ([]byte, error),
	extraHeaders map[string]string,
) (*http.Response, error) {
	c.mu.Lock()
	startIdx := c.activeIdx
	c.mu.Unlock()

	var lastErr error
	n := len(c.endpoints)
	for attempt := 0; attempt < n; attempt++ {
		idx := (startIdx + attempt) % n
		ep := c.endpoints[idx]
		reqURL := ep + path

		var bodyReader io.Reader
		hasBody := false
		if buildBody != nil {
			body, err := buildBody(ep)
			if err != nil {
				return nil, err
			}
			if body != nil {
				bodyReader = bytes.NewReader(body)
				hasBody = true
			}
		}
		req, err := http.NewRequestWithContext(ctx, method, reqURL, bodyReader)
		if err != nil {
			lastErr = err
			continue
		}
		req.Header.Set("Authorization", "Bearer "+c.token)
		if hasBody {
			req.Header.Set("Content-Type", "application/json")
		}
		for k, v := range extraHeaders {
			req.Header.Set(k, v)
		}

		reqStart := time.Now()
		resp, err := c.http.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode >= 502 && resp.StatusCode <= 504 && attempt+1 < n {
			_ = resp.Body.Close()
			lastErr = fmt.Errorf("upstream %s returned %d", ep, resp.StatusCode)
			continue
		}
		rttMs := time.Since(reqStart).Milliseconds()
		c.mu.Lock()
		if idx != startIdx {
			c.activeIdx = idx
		}
		// Only sample fast non-long-poll calls (or record when <1500ms) so 3.5s idle claim waits don't skew ping.
		if path != "/api/judge-workers/claim" || rttMs < 1500 {
			c.lastRTTMs = rttMs
		}
		c.mu.Unlock()
		return resp, nil
	}
	if lastErr == nil {
		lastErr = errors.New("all arena endpoints failed")
	}
	return nil, lastErr
}

// PairResponse holds the freshly minted worker token and pool config returned by POST /api/judge-workers/pair.
type PairResponse struct {
	OK              bool   `json:"ok"`
	Token           string `json:"token"`
	NodeID          string `json:"nodeId"`
	Name            string `json:"name"`
	Pool            string `json:"pool"`
	Slots           int    `json:"slots"`
	ScopedContestID string `json:"scopedContestId,omitempty"`
	Error           string `json:"error,omitempty"`
}

// ValidateArenaURL validates a worker's Arena base URL (strictly http/https, non-empty host,
// no embedded credentials, query string, or fragment, and blocks cloud metadata / link-local IPs).
var awsIPv6IMDS = net.ParseIP("fd00:ec2::254")

func isBlockedArenaIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
		return true
	}
	return awsIPv6IMDS != nil && ip.Equal(awsIPv6IMDS)
}

func safePairDialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	if ip := net.ParseIP(host); ip != nil {
		if isBlockedArenaIP(ip) {
			return nil, fmt.Errorf("pairing target IP %s is blocked", ip.String())
		}
		var d net.Dialer
		d.Timeout = 10 * time.Second
		return d.DialContext(ctx, network, addr)
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	var allowed net.IP
	for _, entry := range ips {
		if isBlockedArenaIP(entry.IP) {
			return nil, fmt.Errorf("pairing target %q resolved to blocked IP %s", host, entry.IP.String())
		}
		if allowed == nil {
			allowed = entry.IP
		}
	}
	if allowed == nil {
		return nil, fmt.Errorf("no IP addresses resolved for %q", host)
	}
	var d net.Dialer
	d.Timeout = 10 * time.Second
	return d.DialContext(ctx, network, net.JoinHostPort(allowed.String(), port))
}

func ValidateArenaURL(raw string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(raw), "/")
	if base == "" {
		return "", errors.New("arena URL is required")
	}
	parsed, err := url.Parse(base)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("invalid arena URL %q (must start with https:// or http://)", raw)
	}
	if parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("arena URL %q must not contain credentials, query parameters, or fragments", raw)
	}
	hostname := strings.Trim(strings.ToLower(parsed.Hostname()), "[]")
	if ip := net.ParseIP(hostname); ip != nil {
		if isBlockedArenaIP(ip) {
			return "", fmt.Errorf("arena URL host %q is not allowed", hostname)
		}
	}
	return base, nil
}

// PairWithCode exchanges a 5-minute single-use 6-digit pairing code from Admin Studio for a worker bearer token (#731).
func PairWithCode(ctx context.Context, arenaBaseURL, code, workerName string) (*PairResponse, error) {
	base, err := ValidateArenaURL(arenaBaseURL)
	if err != nil {
		return nil, err
	}
	parsed, err := url.Parse(base)
	if err != nil {
		return nil, err
	}
	targetURL := parsed.JoinPath("/api/judge-workers/pair").String()

	payload := map[string]string{"code": strings.TrimSpace(code)}
	if n := strings.TrimSpace(workerName); n != "" {
		payload["name"] = n
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DialContext = safePairDialContext
	httpCli := &http.Client{
		Timeout:   15 * time.Second,
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := httpCli.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach Arena at %s: %w", base, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return nil, fmt.Errorf("pairing failed: unexpected redirect (%d) from %s — check the Arena URL", resp.StatusCode, base)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if err != nil {
		return nil, err
	}
	var out PairResponse
	if len(body) > 0 {
		_ = json.Unmarshal(body, &out)
	}
	if resp.StatusCode >= 400 || !out.OK || strings.TrimSpace(out.Token) == "" {
		msg := strings.TrimSpace(out.Error)
		if msg == "" {
			msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return nil, fmt.Errorf("pairing failed: %s", msg)
	}
	return &out, nil
}

package loadtest

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Config defines a multi-team staging stress test against Arena or Slim LAN (#730).
type Config struct {
	BaseURL           string
	Slug              string
	Teams             int
	Duration          time.Duration
	PollInterval      time.Duration
	SubmitsPerMin     int
	IdeRunsPerMin     int
	UsernamePrefix    string
	Password          string
	Tokens            []string // Optional pre-authenticated Bearer tokens (skips /login)
	SubmitProblemID   string
	SubmitLanguage    string
	SubmitCode        string
	FetchPDF          bool
	HiddenTabFraction float64       // Fraction of teams simulating hidden-tab SSE pause/resume (0..1)
	HTTPTimeout       time.Duration
	ReportURL         string        // Optional staging Arena /api/icpc/<slug>/loadtest/telemetry URL
	RunToken          string        // Optional Bearer token for ReportURL telemetry bridge
	ReportInterval    time.Duration // Optional telemetry push cadence (default 2s)
}

// EndpointSummary holds latency percentiles and HTTP status counts for one endpoint bucket.
type EndpointSummary struct {
	Count     int64   `json:"count"`
	OK2xx     int64   `json:"ok2xx"`
	NotMod304 int64   `json:"notMod304"`
	Errors    int64   `json:"errors"`
	P50Ms     float64 `json:"p50Ms"`
	P95Ms     float64 `json:"p95Ms"`
	P99Ms     float64 `json:"p99Ms"`
}

// Report is the aggregated result of a loadtest run.
type Report struct {
	BaseURL          string                     `json:"baseUrl"`
	Slug             string                     `json:"slug"`
	Teams            int                        `json:"teams"`
	ElapsedMs        int64                      `json:"elapsedMs"`
	LoggedInTeams    int64                      `json:"loggedInTeams"`
	SSEConnected     int64                      `json:"sseConnected"`
	SSEDrops         int64                      `json:"sseDrops"`
	CacheHitRatioPct float64                    `json:"cacheHitRatioPct"`
	TotalRequests    int64                      `json:"totalRequests"`
	TotalErrors      int64                      `json:"totalErrors"`
	IdeShed503       int64                      `json:"ideShed503,omitempty"`
	IdeRate429       int64                      `json:"ideRate429,omitempty"`
	Endpoints        map[string]EndpointSummary `json:"endpoints"`
}

type bucket struct {
	mu        sync.Mutex
	count     int64
	ok2xx     int64
	notMod304 int64
	errors    int64
	samples   []float64 // capped reservoir to bound memory during long runs
}

const maxLatencySamples = 20_000

func (b *bucket) record(status int, latencyMs float64, err error) {
	b.mu.Lock()
	b.count++
	if err != nil || status >= 400 || status == 0 {
		b.errors++
	} else if status == http.StatusNotModified {
		b.notMod304++
	} else {
		b.ok2xx++
	}
	if len(b.samples) < maxLatencySamples {
		b.samples = append(b.samples, latencyMs)
	} else {
		idx := rand.Int63n(b.count)
		if idx < maxLatencySamples {
			b.samples[idx] = latencyMs
		}
	}
	b.mu.Unlock()
}

func (b *bucket) summarize() EndpointSummary {
	b.mu.Lock()
	out := EndpointSummary{
		Count:     b.count,
		OK2xx:     b.ok2xx,
		NotMod304: b.notMod304,
		Errors:    b.errors,
	}
	var cp []float64
	if len(b.samples) > 0 {
		cp = make([]float64, len(b.samples))
		copy(cp, b.samples)
	}
	b.mu.Unlock()
	if len(cp) == 0 {
		return out
	}
	sort.Float64s(cp)
	out.P50Ms = percentile(cp, 0.50)
	out.P95Ms = percentile(cp, 0.95)
	out.P99Ms = percentile(cp, 0.99)
	return out
}

func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	idx := int(float64(len(sorted)-1) * p)
	if idx < 0 {
		idx = 0
	}
	if idx >= len(sorted) {
		idx = len(sorted) - 1
	}
	return sorted[idx]
}

type metrics struct {
	mu            sync.Mutex
	buckets       map[string]*bucket
	loggedInTeams atomic.Int64
	sseConnected  atomic.Int64
	sseDrops      atomic.Int64
	ideShed503    atomic.Int64
	ideRate429    atomic.Int64
	submitSeq     atomic.Int64
	pendingSubs   sync.Map // submissionID (string) -> submittedAt (time.Time)
}

func newMetrics() *metrics {
	return &metrics{buckets: make(map[string]*bucket)}
}

func (m *metrics) record(name string, status int, d time.Duration, err error) {
	// Intentional IDE load-shedding (503/429 under Protection Mode) is expected behavior,
	// not a server/network error — matches tools/icpc-lab playbook grading.
	effectiveStatus := status
	if name == "ide_run" && err == nil && (status == http.StatusServiceUnavailable || status == http.StatusTooManyRequests) {
		effectiveStatus = http.StatusOK
	}
	m.mu.Lock()
	b, ok := m.buckets[name]
	if !ok {
		b = &bucket{}
		m.buckets[name] = b
	}
	m.mu.Unlock()
	b.record(effectiveStatus, float64(d.Microseconds())/1000.0, err)
}

var awsIPv6IMDS = net.ParseIP("fd00:ec2::254")

func isBlockedIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
		return true
	}
	if awsIPv6IMDS != nil && ip.Equal(awsIPv6IMDS) {
		return true
	}
	return false
}

func validateTargetURL(raw, label string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("%s URL is empty", label)
	}
	parsed, err := url.ParseRequestURI(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid %s URL: %w", label, err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", fmt.Errorf("%s URL must use http or https", label)
	}
	if parsed.User != nil {
		return "", fmt.Errorf("%s URL must not contain embedded credentials", label)
	}
	host := strings.ToLower(strings.TrimRight(parsed.Hostname(), "."))
	if host == "" {
		return "", fmt.Errorf("%s URL has no hostname", label)
	}
	// Hard-block primary production domains so staging load tests never hit live contests.
	if host == "psutacm.com" || host == "www.psutacm.com" || host == "arena.psutacm.com" || host == "judge.psutacm.com" {
		return "", fmt.Errorf("refusing to target production host %q for %s", host, label)
	}
	if host == "metadata.google.internal" || host == "metadata" || strings.HasSuffix(host, ".internal") {
		return "", fmt.Errorf("refusing to target internal metadata host %q for %s", host, label)
	}
	if ip := net.ParseIP(host); ip != nil && isBlockedIP(ip) {
		return "", fmt.Errorf("refusing to target link-local/IMDS/unspecified IP %q for %s", host, label)
	}
	return strings.TrimRight(trimmed, "/"), nil
}

func safeDialContext(base *net.Dialer) func(ctx context.Context, network, addr string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		if ip := net.ParseIP(host); ip != nil {
			if isBlockedIP(ip) {
				return nil, fmt.Errorf("refusing connection to blocked IP %q", host)
			}
			return base.DialContext(ctx, network, addr)
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil {
			return nil, err
		}
		for _, ipAddr := range ips {
			if isBlockedIP(ipAddr.IP) {
				return nil, fmt.Errorf("refusing connection to host %q resolving to blocked IP %s", host, ipAddr.IP.String())
			}
		}
		if len(ips) == 0 {
			return nil, fmt.Errorf("host %q resolved to no IP addresses", host)
		}
		var lastErr error
		for _, ipAddr := range ips {
			conn, dialErr := base.DialContext(ctx, network, net.JoinHostPort(ipAddr.IP.String(), port))
			if dialErr == nil {
				return conn, nil
			}
			lastErr = dialErr
		}
		return nil, lastErr
	}
}

func safeRedirectCheck(label string) func(req *http.Request, via []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("stopped after 5 redirects")
		}
		if _, err := validateTargetURL(req.URL.String(), label); err != nil {
			return err
		}
		if len(via) > 0 {
			prev := via[len(via)-1].URL
			if !strings.EqualFold(prev.Scheme, req.URL.Scheme) || !strings.EqualFold(prev.Host, req.URL.Host) {
				req.Header.Del("Authorization")
				req.Header.Del("Cookie")
			}
		}
		return nil
	}
}

type teamSession struct {
	idx         int
	token       string
	cookies     []*http.Cookie
	etags       map[string]string
	pdfURL      string
	problemID   string
	hiddenCycle bool
}

// Run executes the configured virtual-team load test until ctx is canceled or cfg.Duration elapses.
func Run(ctx context.Context, cfg Config) (*Report, error) {
	cfg.Slug = strings.TrimSpace(cfg.Slug)
	if strings.TrimSpace(cfg.BaseURL) == "" || cfg.Slug == "" {
		return nil, fmt.Errorf("baseUrl and slug are required")
	}
	cleanBase, err := validateTargetURL(cfg.BaseURL, "baseUrl")
	if err != nil {
		return nil, err
	}
	cfg.BaseURL = cleanBase

	cfg.ReportURL = strings.TrimSpace(cfg.ReportURL)
	cfg.RunToken = strings.TrimSpace(cfg.RunToken)
	if cfg.ReportURL != "" {
		cleanReport, err := validateTargetURL(cfg.ReportURL, "reportUrl")
		if err != nil {
			return nil, err
		}
		cfg.ReportURL = cleanReport
		if cfg.RunToken == "" {
			return nil, fmt.Errorf("--run-token (or PXL_LOADTEST_RUN_TOKEN) is required when --report-url is set")
		}
	}

	if len(cfg.Tokens) == 0 && strings.TrimSpace(cfg.Password) == "" {
		return nil, fmt.Errorf("either --password (or PXL_LOADTEST_PASSWORD) or --tokens-file is required")
	}
	if cfg.Teams <= 0 {
		cfg.Teams = 300
	}
	if cfg.Duration <= 0 {
		cfg.Duration = 30 * time.Second
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = 10 * time.Second
	}
	if cfg.HTTPTimeout <= 0 {
		cfg.HTTPTimeout = 15 * time.Second
	}
	if cfg.ReportInterval <= 0 {
		cfg.ReportInterval = 2 * time.Second
	}
	if cfg.SubmitLanguage == "" {
		cfg.SubmitLanguage = "cpp"
	}
	if cfg.UsernamePrefix == "" {
		cfg.UsernamePrefix = "team"
	}

	runCtx, cancel := context.WithTimeout(ctx, cfg.Duration)
	defer cancel()

	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	transport := &http.Transport{
		DialContext:         safeDialContext(dialer),
		MaxIdleConns:        cfg.Teams*2 + 32,
		MaxIdleConnsPerHost: cfg.Teams*2 + 32,
		MaxConnsPerHost:     cfg.Teams*2 + 64,
		IdleConnTimeout:     60 * time.Second,
	}
	httpClient := &http.Client{
		Transport:     transport,
		Timeout:       cfg.HTTPTimeout,
		CheckRedirect: safeRedirectCheck("baseUrl"),
	}
	sseClient := &http.Client{
		Transport:     transport,
		CheckRedirect: safeRedirectCheck("baseUrl"),
	}
	reportClient := &http.Client{
		Transport: &http.Transport{
			DialContext:     safeDialContext(dialer),
			IdleConnTimeout: 30 * time.Second,
		},
		Timeout: 3 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	m := newMetrics()
	started := time.Now()

	// Optional live telemetry bridge back to Arena Staging Load-Test Studio (#783).
	var bridgeWarned atomic.Bool
	var reportDone chan struct{}
	var reportStop context.CancelFunc
	if cfg.ReportURL != "" && cfg.RunToken != "" {
		reportCtx, rCancel := context.WithCancel(runCtx)
		reportStop = rCancel
		reportDone = make(chan struct{})
		go func() {
			defer close(reportDone)
			ticker := time.NewTicker(cfg.ReportInterval)
			defer ticker.Stop()
			for {
				select {
				case <-reportCtx.Done():
					return
				case <-ticker.C:
					pushTelemetry(reportCtx, reportClient, cfg, buildReport(cfg, started, m), m.ideShed503.Load(), m.ideRate429.Load(), false, &bridgeWarned)
				}
			}
		}()
	}

	sessions := make([]*teamSession, cfg.Teams)
	var authMu sync.Mutex
	var authedSessions []*teamSession

	// 1. Stagger team login / token attachment + kickoff /state & PDF download
	var wg sync.WaitGroup
	staggerWindow := min(3*time.Second, cfg.Duration/4)
	for i := 0; i < cfg.Teams; i++ {
		sess := &teamSession{
			idx:         i,
			etags:       make(map[string]string),
			problemID:   cfg.SubmitProblemID,
			hiddenCycle: cfg.HiddenTabFraction > 0 && float64(i)/float64(cfg.Teams) < cfg.HiddenTabFraction,
		}
		if len(cfg.Tokens) > 0 {
			if i < len(cfg.Tokens) {
				sess.token = strings.TrimSpace(cfg.Tokens[i])
			} else if strings.TrimSpace(cfg.Password) == "" {
				// Cycle provided tokens when testing with fewer tokens than virtual teams.
				sess.token = strings.TrimSpace(cfg.Tokens[i%len(cfg.Tokens)])
			}
		}
		sessions[i] = sess

		wg.Add(1)
		go func(s *teamSession) {
			defer wg.Done()
			if staggerWindow > 0 {
				delay := time.Duration(rand.Int63n(int64(staggerWindow)))
				select {
				case <-runCtx.Done():
					return
				case <-time.After(delay):
				}
			}
			if s.token == "" && cfg.Password != "" {
				if ok := loginTeam(runCtx, httpClient, cfg, s, m); !ok {
					return
				}
			}
			m.loggedInTeams.Add(1)

			// Initial kickoff /state fetch BEFORE publishing session to burst goroutines
			// so s.problemID & s.pdfURL are populated with zero data races.
			pollEndpoint(runCtx, httpClient, cfg, s, "state", "/api/icpc/"+url.PathEscape(cfg.Slug)+"/state", m, true)
			if cfg.FetchPDF && s.pdfURL != "" {
				fetchPDF(runCtx, httpClient, cfg, s, m)
			}

			authMu.Lock()
			authedSessions = append(authedSessions, s)
			authMu.Unlock()

			// Start SSE stream goroutine alongside ETag poll loop
			var sseWg sync.WaitGroup
			sseWg.Add(1)
			go func() {
				defer sseWg.Done()
				runSSELoop(runCtx, sseClient, cfg, s, m)
			}()

			// ETag polling loop (/state, /scoreboard, /clarifications)
			ticker := time.NewTicker(cfg.PollInterval)
			defer ticker.Stop()
			slugEsc := url.PathEscape(cfg.Slug)
			for {
				select {
				case <-runCtx.Done():
					sseWg.Wait()
					return
				case <-ticker.C:
					pollEndpoint(runCtx, httpClient, cfg, s, "state", "/api/icpc/"+slugEsc+"/state", m, false)
					pollEndpoint(runCtx, httpClient, cfg, s, "scoreboard", "/api/icpc/"+slugEsc+"/scoreboard", m, false)
					pollEndpoint(runCtx, httpClient, cfg, s, "clarifications", "/api/icpc/"+slugEsc+"/clarifications", m, false)
				}
			}
		}(sess)
	}

	// Bounded concurrency semaphore for tracked submission & IDE burst goroutines.
	burstSem := make(chan struct{}, max(16, cfg.Teams))

	// 2. Submission burst pacing goroutine
	if cfg.SubmitsPerMin > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			interval := time.Minute / time.Duration(cfg.SubmitsPerMin)
			if interval < 5*time.Millisecond {
				interval = 5 * time.Millisecond
			}
			ticker := time.NewTicker(interval)
			defer ticker.Stop()
			for {
				select {
				case <-runCtx.Done():
					return
				case <-ticker.C:
					authMu.Lock()
					n := len(authedSessions)
					var picked *teamSession
					if n > 0 {
						picked = authedSessions[rand.Intn(n)]
					}
					authMu.Unlock()
					if picked != nil && picked.problemID != "" {
						select {
						case burstSem <- struct{}{}:
							wg.Add(1)
							go func(target *teamSession) {
								defer wg.Done()
								defer func() { <-burstSem }()
								sendSubmit(runCtx, httpClient, cfg, target, m)
							}(picked)
						default:
						}
					}
				}
			}
		}()
	}

	// 3. IDE sample-run burst pacing goroutine
	if cfg.IdeRunsPerMin > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			interval := time.Minute / time.Duration(cfg.IdeRunsPerMin)
			if interval < 5*time.Millisecond {
				interval = 5 * time.Millisecond
			}
			ticker := time.NewTicker(interval)
			defer ticker.Stop()
			for {
				select {
				case <-runCtx.Done():
					return
				case <-ticker.C:
					authMu.Lock()
					n := len(authedSessions)
					var picked *teamSession
					if n > 0 {
						picked = authedSessions[rand.Intn(n)]
					}
					authMu.Unlock()
					if picked != nil {
						select {
						case burstSem <- struct{}{}:
							wg.Add(1)
							go func(target *teamSession) {
								defer wg.Done()
								defer func() { <-burstSem }()
								sendIdeRun(runCtx, httpClient, cfg, target, m)
							}(picked)
						default:
						}
					}
				}
			}
		}()
	}

	wg.Wait()
	if reportStop != nil {
		reportStop()
		<-reportDone
	}
	transport.CloseIdleConnections()

	rep := buildReport(cfg, started, m)
	if cfg.ReportURL != "" && cfg.RunToken != "" {
		finalCtx, finalCancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer finalCancel()
		pushTelemetry(finalCtx, reportClient, cfg, rep, m.ideShed503.Load(), m.ideRate429.Load(), true, &bridgeWarned)
	}
	reportClient.CloseIdleConnections()
	return rep, nil
}

func buildReport(cfg Config, started time.Time, m *metrics) *Report {
	rep := &Report{
		BaseURL:       cfg.BaseURL,
		Slug:          cfg.Slug,
		Teams:         cfg.Teams,
		ElapsedMs:     time.Since(started).Milliseconds(),
		LoggedInTeams: m.loggedInTeams.Load(),
		SSEConnected:  m.sseConnected.Load(),
		SSEDrops:      m.sseDrops.Load(),
		IdeShed503:    m.ideShed503.Load(),
		IdeRate429:    m.ideRate429.Load(),
		Endpoints:     make(map[string]EndpointSummary),
	}

	m.mu.Lock()
	snapshotBuckets := make(map[string]*bucket, len(m.buckets))
	for k, v := range m.buckets {
		snapshotBuckets[k] = v
	}
	m.mu.Unlock()

	var pollTotal, poll304 int64
	for name, b := range snapshotBuckets {
		sum := b.summarize()
		rep.Endpoints[name] = sum
		rep.TotalRequests += sum.Count
		rep.TotalErrors += sum.Errors
		if name == "state" || name == "scoreboard" || name == "clarifications" {
			pollTotal += sum.OK2xx + sum.NotMod304
			poll304 += sum.NotMod304
		}
	}
	if pollTotal > 0 {
		rep.CacheHitRatioPct = float64(poll304) * 100.0 / float64(pollTotal)
	}
	return rep
}

type telemetryPayload struct {
	Source           string                     `json:"source"`
	Running          bool                       `json:"running"`
	Final            bool                       `json:"final"`
	SentAt           string                     `json:"sentAt"`
	Teams            int                        `json:"teams"`
	LoggedInTeams    int64                      `json:"loggedInTeams"`
	SSEConnected     int64                      `json:"sseConnected"`
	SSEDrops         int64                      `json:"sseDrops"`
	CacheHitRatioPct float64                    `json:"cacheHitRatioPct"`
	TotalRequests    int64                      `json:"totalRequests"`
	TotalErrors      int64                      `json:"totalErrors"`
	SubsPerMinTarget int                        `json:"subsPerMinTarget"`
	SubsPerMinActual float64                    `json:"subsPerMinActual"`
	SubmittedOK      int64                      `json:"submittedOk"`
	SubmitP95Ms      float64                    `json:"submitP95Ms"`
	StateP95Ms       float64                    `json:"stateP95Ms"`
	ScoreboardP95Ms  float64                    `json:"scoreboardP95Ms"`
	PdfRequests      int64                      `json:"pdfRequests"`
	PdfErrors        int64                      `json:"pdfErrors"`
	IdeOK            int64                      `json:"ideOk"`
	IdeShed503       int64                      `json:"ideShed503"`
	ErrorRatePct     float64                    `json:"errorRatePct"`
	Endpoints        map[string]EndpointSummary `json:"endpoints,omitempty"`
}

func pushTelemetry(ctx context.Context, cli *http.Client, cfg Config, rep *Report, ideShed503, ideRate429 int64, final bool, warned *atomic.Bool) {
	if rep == nil || cfg.ReportURL == "" || cfg.RunToken == "" {
		return
	}
	submitEp := rep.Endpoints["submit"]
	stateEp := rep.Endpoints["state"]
	boardEp := rep.Endpoints["scoreboard"]
	pdfEp := rep.Endpoints["pdf"]
	ideEp := rep.Endpoints["ide_run"]

	var subsActual float64
	if rep.ElapsedMs > 0 && submitEp.OK2xx > 0 {
		subsActual = float64(submitEp.OK2xx) * 60000.0 / float64(rep.ElapsedMs)
	}
	var errRate float64
	if rep.TotalRequests > 0 {
		errRate = float64(rep.TotalErrors) * 100.0 / float64(rep.TotalRequests)
	}

	ideOk := max(0, ideEp.OK2xx-ideShed503-ideRate429)
	payload := telemetryPayload{
		Source:           "pxl-worker",
		Running:          !final,
		Final:            final,
		SentAt:           time.Now().UTC().Format(time.RFC3339),
		Teams:            rep.Teams,
		LoggedInTeams:    rep.LoggedInTeams,
		SSEConnected:     rep.SSEConnected,
		SSEDrops:         rep.SSEDrops,
		CacheHitRatioPct: rep.CacheHitRatioPct,
		TotalRequests:    rep.TotalRequests,
		TotalErrors:      rep.TotalErrors,
		SubsPerMinTarget: cfg.SubmitsPerMin,
		SubsPerMinActual: subsActual,
		SubmittedOK:      submitEp.OK2xx,
		SubmitP95Ms:      submitEp.P95Ms,
		StateP95Ms:       stateEp.P95Ms,
		ScoreboardP95Ms:  boardEp.P95Ms,
		PdfRequests:      pdfEp.Count,
		PdfErrors:        pdfEp.Errors,
		IdeOK:            ideOk,
		IdeShed503:       ideShed503,
		ErrorRatePct:     errRate,
		Endpoints:        rep.Endpoints,
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.ReportURL, bytes.NewReader(raw))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+cfg.RunToken)
	resp, err := cli.Do(req)
	if err != nil {
		if ctx.Err() == nil && warned != nil && warned.CompareAndSwap(false, true) {
			fmt.Fprintf(os.Stderr, "[loadtest] telemetry bridge push failed: %v\n", err)
		}
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()
	if resp.StatusCode >= 300 {
		if warned != nil && warned.CompareAndSwap(false, true) {
			fmt.Fprintf(os.Stderr, "[loadtest] telemetry bridge returned HTTP %d (check --report-url and --run-token)\n", resp.StatusCode)
		}
	}
}

func applyAuth(req *http.Request, s *teamSession) {
	if s.token != "" {
		req.Header.Set("Authorization", "Bearer "+s.token)
	}
	for _, c := range s.cookies {
		req.AddCookie(c)
	}
}

func loginTeam(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) bool {
	username := fmt.Sprintf("%s%03d", cfg.UsernamePrefix, s.idx+1)
	body, _ := json.Marshal(map[string]string{
		"username": username,
		"password": cfg.Password,
	})
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		cfg.BaseURL+"/api/icpc/"+url.PathEscape(cfg.Slug)+"/login",
		bytes.NewReader(body),
	)
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	t0 := time.Now()
	resp, err := cli.Do(req)
	d := time.Since(t0)
	if err != nil {
		m.record("login", 0, d, err)
		return false
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	m.record("login", resp.StatusCode, d, nil)
	if resp.StatusCode >= 400 {
		return false
	}
	s.cookies = resp.Cookies()
	var parsed struct {
		Token string `json:"token"`
	}
	if json.Unmarshal(raw, &parsed) == nil && parsed.Token != "" {
		s.token = parsed.Token
	}
	return true
}

func pollEndpoint(
	ctx context.Context,
	cli *http.Client,
	cfg Config,
	s *teamSession,
	metricName string,
	relPath string,
	m *metrics,
	inspectState bool,
) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.BaseURL+relPath, nil)
	if err != nil {
		return
	}
	applyAuth(req, s)
	if etag := s.etags[metricName]; etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	t0 := time.Now()
	resp, err := cli.Do(req)
	d := time.Since(t0)
	if err != nil {
		if ctx.Err() == nil {
			m.record(metricName, 0, d, err)
		}
		return
	}
	defer resp.Body.Close()
	if et := resp.Header.Get("ETag"); et != "" {
		s.etags[metricName] = et
	}
	if inspectState && resp.StatusCode == http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
		var st struct {
			Contest struct {
				ProblemsetPdfURL string `json:"problemsetPdfUrl"`
			} `json:"contest"`
			Problems []struct {
				ID              string `json:"id"`
				StatementPdfURL string `json:"statementPdfUrl"`
			} `json:"problems"`
		}
		if json.Unmarshal(raw, &st) == nil {
			if st.Contest.ProblemsetPdfURL != "" {
				s.pdfURL = st.Contest.ProblemsetPdfURL
			} else if len(st.Problems) > 0 && st.Problems[0].StatementPdfURL != "" {
				s.pdfURL = st.Problems[0].StatementPdfURL
			}
			if s.problemID == "" && len(st.Problems) > 0 {
				s.problemID = st.Problems[0].ID
			}
		}
	} else {
		_, _ = io.Copy(io.Discard, resp.Body)
	}
	m.record(metricName, resp.StatusCode, d, nil)
}

func fetchPDF(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) {
	rawPath := strings.TrimSpace(s.pdfURL)
	// Restrict PDF fetches to same-origin relative /api/icpc/ paths to prevent SSRF / credential leaks.
	if !strings.HasPrefix(rawPath, "/api/icpc/") || strings.Contains(rawPath, "://") {
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.BaseURL+rawPath, nil)
	if err != nil {
		return
	}
	// Omit auth headers on signed CDN-cacheable URLs so Cloudflare Edge serves HITs rather than BYPASS.
	isPublicSignedCDN := strings.Contains(rawPath, "/statement-asset/") || strings.Contains(rawPath, "/problemset-pdf/")
	if !isPublicSignedCDN {
		applyAuth(req, s)
	}
	t0 := time.Now()
	resp, err := cli.Do(req)
	d := time.Since(t0)
	if err != nil {
		if ctx.Err() == nil {
			m.record("pdf", 0, d, err)
		}
		return
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	m.record("pdf", resp.StatusCode, d, nil)
}

func runSSELoop(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) {
	slugEsc := url.PathEscape(cfg.Slug)
	for ctx.Err() == nil {
		streamCtx := ctx
		var streamCancel context.CancelFunc
		if s.hiddenCycle {
			// Simulate hidden-tab SSE pause/resume cycle
			streamCtx, streamCancel = context.WithTimeout(ctx, max(2*time.Second, cfg.Duration/3))
		}
		req, err := http.NewRequestWithContext(
			streamCtx,
			http.MethodGet,
			cfg.BaseURL+"/api/icpc/"+slugEsc+"/stream",
			nil,
		)
		if err != nil {
			if streamCancel != nil {
				streamCancel()
			}
			return
		}
		req.Header.Set("Accept", "text/event-stream")
		applyAuth(req, s)

		t0 := time.Now()
		resp, err := cli.Do(req)
		if err != nil {
			if streamCancel != nil {
				streamCancel()
			}
			if ctx.Err() == nil && streamCtx.Err() == nil {
				m.sseDrops.Add(1)
				m.record("sse", 0, time.Since(t0), err)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(1 * time.Second):
				continue
			}
		}

		m.record("sse", resp.StatusCode, time.Since(t0), nil)
		if resp.StatusCode == http.StatusOK {
			m.sseConnected.Add(1)
			scanner := bufio.NewScanner(resp.Body)
			scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
			var curEvent string
			for scanner.Scan() {
				if streamCtx.Err() != nil {
					break
				}
				line := scanner.Text()
				if line == "" {
					curEvent = ""
					continue
				}
				if strings.HasPrefix(line, "event:") {
					curEvent = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
					continue
				}
				if curEvent == "submission_verdict" && strings.HasPrefix(line, "data:") {
					dataStr := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
					var ev struct {
						SubmissionID string `json:"submissionId"`
						Verdict      string `json:"verdict"`
					}
					if json.Unmarshal([]byte(dataStr), &ev) == nil && ev.SubmissionID != "" && ev.Verdict != "" && ev.Verdict != "PENDING" {
						if sentRaw, loaded := m.pendingSubs.LoadAndDelete(ev.SubmissionID); loaded {
							if sentAt, ok := sentRaw.(time.Time); ok {
								m.record("verdict_e2e", http.StatusOK, time.Since(sentAt), nil)
							}
						}
					}
				}
			}
			if ctx.Err() == nil && streamCtx.Err() == nil {
				m.sseDrops.Add(1)
			}
		} else {
			m.sseDrops.Add(1)
		}
		_ = resp.Body.Close()
		if streamCancel != nil {
			streamCancel()
		}
		// Pause briefly (simulating hidden tab or reconnect backoff)
		wait := 1500 * time.Millisecond
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// buildLoadtestPayload generates unique realistic contest source code (C++ with <bits/stdc++.h>,
// Java, and Python, mixing AC/WA/TLE/CE behaviors) so submissions exercise real compilation
// instead of hitting 100% compile-cache memoization.
func buildLoadtestPayload(cfg Config, seq int64) (lang string, code string) {
	if strings.TrimSpace(cfg.SubmitCode) != "" {
		lang = strings.TrimSpace(cfg.SubmitLanguage)
		if lang == "" {
			lang = "cpp"
		}
		comment := fmt.Sprintf("// lt-%d\n", seq)
		if lang == "python" {
			comment = fmt.Sprintf("# lt-%d\n", seq)
		}
		return lang, comment + cfg.SubmitCode
	}
	switch seq % 6 {
	case 0, 1:
		// C++20 <bits/stdc++.h> AC
		return "cpp", fmt.Sprintf("// lt-cpp-ac-%d\n#include <bits/stdc++.h>\nusing namespace std;\nint main(){ios::sync_with_stdio(false);cin.tie(nullptr);long long a,b;if(cin>>a>>b)cout<<(a+b)<<'\\n';return 0;}\n", seq)
	case 2:
		// C++20 <bits/stdc++.h> WA
		return "cpp", fmt.Sprintf("// lt-cpp-wa-%d\n#include <bits/stdc++.h>\nusing namespace std;\nint main(){long long a,b;if(cin>>a>>b)cout<<(a+b+1)<<'\\n';return 0;}\n", seq)
	case 3:
		// C++20 Compile Error (exercises fast CE path)
		return "cpp", fmt.Sprintf("// lt-cpp-ce-%d\n#include <bits/stdc++.h>\nint main(){ this_symbol_does_not_exist_%d(); }\n", seq, seq)
	case 4:
		// Java 21
		return "java", fmt.Sprintf("// lt-java-%d\nimport java.util.*;\npublic class Main { public static void main(String[] args){ Scanner sc=new Scanner(System.in); if(sc.hasNextLong()){ long a=sc.nextLong(), b=sc.nextLong(); System.out.println(a+b); } } }\n", seq)
	default:
		// Python 3
		return "python", fmt.Sprintf("# lt-py-%d\nimport sys\ndata = sys.stdin.read().split()\nif len(data) >= 2:\n    print(int(data[0]) + int(data[1]))\n", seq)
	}
}

func sendSubmit(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) {
	seq := m.submitSeq.Add(1)
	lang, code := buildLoadtestPayload(cfg, seq)
	body, _ := json.Marshal(map[string]any{
		"problemId":      s.problemID,
		"language":       lang,
		"code":           code,
		"allowDuplicate": true,
	})
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		cfg.BaseURL+"/api/icpc/"+url.PathEscape(cfg.Slug)+"/submit",
		bytes.NewReader(body),
	)
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	applyAuth(req, s)
	t0 := time.Now()
	resp, err := cli.Do(req)
	d := time.Since(t0)
	if err != nil {
		if ctx.Err() == nil {
			m.record("submit", 0, d, err)
		}
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 32*1024))
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		var parsed struct {
			OK         bool `json:"ok"`
			Submission struct {
				ID      string `json:"id"`
				Verdict string `json:"verdict"`
			} `json:"submission"`
		}
		if json.Unmarshal(raw, &parsed) == nil && parsed.OK && parsed.Submission.ID != "" {
			if parsed.Submission.Verdict != "" && parsed.Submission.Verdict != "PENDING" {
				m.record("verdict_e2e", http.StatusOK, d, nil)
			} else {
				m.pendingSubs.Store(parsed.Submission.ID, t0)
				if seq%64 == 0 {
					cutoff := time.Now().Add(-5 * time.Minute)
					m.pendingSubs.Range(func(k, v any) bool {
						if ts, ok := v.(time.Time); ok && ts.Before(cutoff) {
							m.pendingSubs.Delete(k)
						}
						return true
					})
				}
			}
		}
	}
	m.record("submit", resp.StatusCode, d, nil)
}

func sendIdeRun(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) {
	seq := m.submitSeq.Add(1)
	lang, code := buildLoadtestPayload(cfg, seq)
	// Avoid intentional CE case for IDE sample runs
	if seq%6 == 3 && strings.TrimSpace(cfg.SubmitCode) == "" {
		lang, code = buildLoadtestPayload(cfg, seq+1)
	}
	body, _ := json.Marshal(map[string]any{
		"language": lang,
		"code":     code,
		"inputs":   []map[string]string{{"input": "2 3\n"}},
	})
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		cfg.BaseURL+"/api/ide/public-run",
		bytes.NewReader(body),
	)
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	applyAuth(req, s)
	t0 := time.Now()
	resp, err := cli.Do(req)
	d := time.Since(t0)
	if err != nil {
		if ctx.Err() == nil {
			m.record("ide_run", 0, d, err)
		}
		return
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode == http.StatusServiceUnavailable {
		m.ideShed503.Add(1)
	} else if resp.StatusCode == http.StatusTooManyRequests {
		m.ideRate429.Add(1)
	}
	m.record("ide_run", resp.StatusCode, d, nil)
}

// FormatSummary renders a clean operator-friendly text report.
func (r *Report) FormatSummary() string {
	var b strings.Builder
	fmt.Fprintf(&b, "PXL Load Test Summary — %s (contest: %s)\n", r.BaseURL, r.Slug)
	fmt.Fprintf(&b, "Teams: %d (logged in: %d) | Elapsed: %dms | Total reqs: %d | Errors: %d\n",
		r.Teams, r.LoggedInTeams, r.ElapsedMs, r.TotalRequests, r.TotalErrors)
	fmt.Fprintf(&b, "SSE connects: %d (drops: %d) | ETag 304 cache hit ratio: %.1f%%\n\n",
		r.SSEConnected, r.SSEDrops, r.CacheHitRatioPct)
	fmt.Fprintf(&b, "%-16s %7s %7s %7s %7s %8s %8s %8s\n",
		"ENDPOINT", "COUNT", "2XX", "304", "ERR", "P50(ms)", "P95(ms)", "P99(ms)")

	names := make([]string, 0, len(r.Endpoints))
	for k := range r.Endpoints {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, name := range names {
		e := r.Endpoints[name]
		fmt.Fprintf(&b, "%-16s %7d %7d %7d %7d %8.1f %8.1f %8.1f\n",
			name, e.Count, e.OK2xx, e.NotMod304, e.Errors, e.P50Ms, e.P95Ms, e.P99Ms)
	}
	return b.String()
}

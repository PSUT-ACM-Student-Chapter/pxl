package loadtest

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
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
	HiddenTabFraction float64 // Fraction of teams simulating hidden-tab SSE pause/resume (0..1)
	HTTPTimeout       time.Duration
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
	defer b.mu.Unlock()
	out := EndpointSummary{
		Count:     b.count,
		OK2xx:     b.ok2xx,
		NotMod304: b.notMod304,
		Errors:    b.errors,
	}
	if len(b.samples) == 0 {
		return out
	}
	cp := make([]float64, len(b.samples))
	copy(cp, b.samples)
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
}

func newMetrics() *metrics {
	return &metrics{buckets: make(map[string]*bucket)}
}

func (m *metrics) record(name string, status int, d time.Duration, err error) {
	m.mu.Lock()
	b, ok := m.buckets[name]
	if !ok {
		b = &bucket{}
		m.buckets[name] = b
	}
	m.mu.Unlock()
	b.record(status, float64(d.Microseconds())/1000.0, err)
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
	cfg.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	cfg.Slug = strings.TrimSpace(cfg.Slug)
	if cfg.BaseURL == "" || cfg.Slug == "" {
		return nil, fmt.Errorf("baseUrl and slug are required")
	}
	if len(cfg.Tokens) == 0 && strings.TrimSpace(cfg.Password) == "" {
		return nil, fmt.Errorf("either --password (or PXL_LOADTEST_PASSWORD) or --tokens-file is required")
	}
	if _, err := url.ParseRequestURI(cfg.BaseURL); err != nil {
		return nil, fmt.Errorf("invalid baseUrl: %w", err)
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
	if cfg.SubmitLanguage == "" {
		cfg.SubmitLanguage = "cpp"
	}
	if cfg.SubmitCode == "" {
		cfg.SubmitCode = "#include <iostream>\nint main(){ int a,b; if(std::cin>>a>>b) std::cout<<(a+b)<<\"\\n\"; }\n"
	}
	if cfg.UsernamePrefix == "" {
		cfg.UsernamePrefix = "team"
	}

	runCtx, cancel := context.WithTimeout(ctx, cfg.Duration)
	defer cancel()

	transport := &http.Transport{
		MaxIdleConns:        cfg.Teams*2 + 32,
		MaxIdleConnsPerHost: cfg.Teams*2 + 32,
		MaxConnsPerHost:     cfg.Teams*2 + 64,
		IdleConnTimeout:     60 * time.Second,
	}
	httpClient := &http.Client{Transport: transport, Timeout: cfg.HTTPTimeout}
	sseClient := &http.Client{Transport: transport} // no fixed request timeout for SSE streams

	m := newMetrics()
	started := time.Now()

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
	transport.CloseIdleConnections()

	rep := &Report{
		BaseURL:       cfg.BaseURL,
		Slug:          cfg.Slug,
		Teams:         cfg.Teams,
		ElapsedMs:     time.Since(started).Milliseconds(),
		LoggedInTeams: m.loggedInTeams.Load(),
		SSEConnected:  m.sseConnected.Load(),
		SSEDrops:      m.sseDrops.Load(),
		Endpoints:     make(map[string]EndpointSummary),
	}

	var pollTotal, poll304 int64
	m.mu.Lock()
	for name, b := range m.buckets {
		sum := b.summarize()
		rep.Endpoints[name] = sum
		rep.TotalRequests += sum.Count
		rep.TotalErrors += sum.Errors
		if name == "state" || name == "scoreboard" || name == "clarifications" {
			pollTotal += sum.OK2xx + sum.NotMod304
			poll304 += sum.NotMod304
		}
	}
	m.mu.Unlock()
	if pollTotal > 0 {
		rep.CacheHitRatioPct = float64(poll304) * 100.0 / float64(pollTotal)
	}
	return rep, nil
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
			for scanner.Scan() {
				if streamCtx.Err() != nil {
					break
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

func sendSubmit(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) {
	body, _ := json.Marshal(map[string]string{
		"problemId": s.problemID,
		"language":  cfg.SubmitLanguage,
		"code":      cfg.SubmitCode,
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
	_, _ = io.Copy(io.Discard, resp.Body)
	m.record("submit", resp.StatusCode, d, nil)
}

func sendIdeRun(ctx context.Context, cli *http.Client, cfg Config, s *teamSession, m *metrics) {
	body, _ := json.Marshal(map[string]any{
		"language": cfg.SubmitLanguage,
		"code":     cfg.SubmitCode,
		"stdin":    "2 3\n",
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

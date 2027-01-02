package sserelay

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	maxUpstreamLineBytes   = 256 * 1024
	maxScoreboardBodyBytes = 4 * 1024 * 1024
	clientQueueDepth       = 16
	keepaliveInterval      = 25 * time.Second
	upstreamStallTimeout   = 75 * time.Second // 3x Arena's 25s SSE keepalive
	staleErrorMaxAge       = 30 * time.Second
	errorRetryCooldown     = 2 * time.Second
	numClientShards        = 64
)

var validSlugRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$`)

// Config configures the Go public spectator SSE fan-out relay (#592).
type Config struct {
	UpstreamURL           string
	ContestSlug           string
	ProjectorKey          string
	ListenAddr            string
	MaxClients            int
	CorsOrigin            string
	ScoreboardCacheTTL    time.Duration
	AllowInsecureUpstream bool
}

func (c *Config) Validate() error {
	c.UpstreamURL = strings.TrimRight(strings.TrimSpace(c.UpstreamURL), "/")
	c.ContestSlug = strings.TrimSpace(c.ContestSlug)
	c.ProjectorKey = strings.TrimSpace(c.ProjectorKey)
	c.ListenAddr = strings.TrimSpace(c.ListenAddr)
	if c.ListenAddr == "" {
		c.ListenAddr = "0.0.0.0:8096"
	}
	if c.MaxClients <= 0 {
		c.MaxClients = 10000
	}
	if c.MaxClients > 50000 {
		c.MaxClients = 50000
	}
	if c.CorsOrigin == "" {
		c.CorsOrigin = "*"
	}
	if c.ScoreboardCacheTTL <= 0 {
		c.ScoreboardCacheTTL = 3 * time.Second
	}
	if !validSlugRe.MatchString(c.ContestSlug) {
		return fmt.Errorf("invalid contest slug %q: must match [a-zA-Z0-9][a-zA-Z0-9._-]{0,63}", c.ContestSlug)
	}
	if c.ProjectorKey == "" {
		return errors.New("projector key is required (use --projector-key or PXL_PROJECTOR_KEY)")
	}
	u, err := url.Parse(c.UpstreamURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("invalid upstream URL %q", c.UpstreamURL)
	}
	if u.User != nil {
		return errors.New("upstream URL must not contain embedded credentials")
	}
	if u.Scheme == "http" && !c.AllowInsecureUpstream && !isLoopbackHost(u.Hostname()) {
		return fmt.Errorf("refusing plaintext HTTP to non-loopback upstream %q (pass --allow-insecure-upstream for private LAN)", u.Hostname())
	}
	return nil
}

func isLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// sanitizePublicEvent verifies defense-in-depth that ONLY public contest events
// (never team-private submission_progress / submission_verdict or teamId/userId-scoped payloads)
// are relayed, returning single-line compacted JSON safe for SSE framing.
func sanitizePublicEvent(eventType, data string) ([]byte, bool) {
	switch eventType {
	case "scoreboard_delta", "contest_update", "clarification":
	default:
		return nil, false
	}
	var envelope struct {
		TeamID *string `json:"teamId"`
		UserID *string `json:"userId"`
	}
	if err := json.Unmarshal([]byte(data), &envelope); err != nil {
		return nil, false
	}
	if envelope.TeamID != nil && strings.TrimSpace(*envelope.TeamID) != "" {
		return nil, false
	}
	if envelope.UserID != nil && strings.TrimSpace(*envelope.UserID) != "" {
		return nil, false
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, []byte(data)); err != nil {
		return nil, false
	}
	return compact.Bytes(), true
}

func etagMatches(ifNoneMatch, etag string) bool {
	if ifNoneMatch == "" || etag == "" {
		return false
	}
	norm := func(s string) string {
		s = strings.TrimSpace(s)
		s = strings.TrimPrefix(s, "W/")
		return strings.TrimSpace(s)
	}
	target := norm(etag)
	for _, part := range strings.Split(ifNoneMatch, ",") {
		p := strings.TrimSpace(part)
		if p == "*" || norm(p) == target {
			return true
		}
	}
	return false
}

type cachedScoreboard struct {
	body        []byte
	etag        string
	fetchedAt   time.Time
	lastErrorAt time.Time
}

type clientShard struct {
	mu      sync.RWMutex
	clients map[chan []byte]struct{}
}

// Relay opens 1 upstream public projector SSE connection + coalesced scoreboard snapshot cache
// and fans out public events across sharded subscriber maps to thousands of concurrent spectators.
type Relay struct {
	cfg        Config
	httpClient *http.Client
	sseClient  *http.Client

	shards        [numClientShards]clientShard
	clientSeq     atomic.Uint64
	activeClients atomic.Int64

	sbMu         sync.Mutex
	sbCache      cachedScoreboard
	sbInFlight   bool
	sbWaiters    []chan error
	sbRefreshCh  chan struct{}

	baseCtxMu sync.RWMutex
	baseCtx   context.Context

	upstreamConnected   atomic.Bool
	eventsRelayed       atomic.Int64
	eventsFiltered      atomic.Int64
	droppedFrames       atomic.Int64
	scoreboardHits      atomic.Int64
	scoreboardRefreshes atomic.Int64
}

func New(cfg Config) (*Relay, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	r := &Relay{
		cfg: cfg,
		httpClient: &http.Client{
			Timeout: 8 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		sseClient: &http.Client{
			Transport: &http.Transport{
				ResponseHeaderTimeout: 10 * time.Second,
			},
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		sbRefreshCh: make(chan struct{}, 1),
		baseCtx:     context.Background(),
	}
	for i := range r.shards {
		r.shards[i].clients = make(map[chan []byte]struct{}, 16)
	}
	return r, nil
}

// ListenAddr returns the validated HTTP listen address (defaulting to 0.0.0.0:8096).
func (r *Relay) ListenAddr() string {
	return r.cfg.ListenAddr
}

// RunUpstreamLoop maintains the single upstream Arena SSE connection and single trailing-debounce
// scoreboard warmer goroutine until ctx is canceled.
func (r *Relay) RunUpstreamLoop(ctx context.Context) {
	r.baseCtxMu.Lock()
	r.baseCtx = ctx
	r.baseCtxMu.Unlock()

	var warmerWg sync.WaitGroup
	warmerWg.Add(1)
	go func() {
		defer warmerWg.Done()
		r.scoreboardWarmerLoop(ctx)
	}()
	defer warmerWg.Wait()

	streamURL := fmt.Sprintf("%s/api/icpc/%s/stream", r.cfg.UpstreamURL, url.PathEscape(r.cfg.ContestSlug))
	backoff := 500 * time.Millisecond

	for ctx.Err() == nil {
		started := time.Now()
		err := r.pumpUpstreamOnce(ctx, streamURL)
		r.upstreamConnected.Store(false)
		if ctx.Err() != nil {
			return
		}

		// Reset backoff if session was healthy (>=10s), e.g. Arena's clean 30-min rotation.
		if time.Since(started) >= 10*time.Second {
			backoff = 500 * time.Millisecond
		}

		var wait time.Duration
		if err == nil && time.Since(started) >= 10*time.Second {
			wait = time.Duration(150+rand.IntN(150)) * time.Millisecond
		} else {
			if err != nil {
				log.Printf("[sse-relay] upstream stream disconnected (%v), reconnecting in %s", err, backoff)
			}
			wait = time.Duration(float64(backoff) * (0.75 + rand.Float64()*0.5))
			backoff *= 2
			if backoff > 10*time.Second {
				backoff = 10 * time.Second
			}
		}

		t := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
	}
}

func (r *Relay) scoreboardWarmerLoop(ctx context.Context) {
	minInterval := r.cfg.ScoreboardCacheTTL
	if minInterval > time.Second {
		minInterval = time.Second
	}
	var lastWarm time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-r.sbRefreshCh:
			if since := time.Since(lastWarm); since < minInterval {
				t := time.NewTimer(minInterval - since)
				select {
				case <-ctx.Done():
					t.Stop()
					return
				case <-t.C:
				}
			}
			lastWarm = time.Now()
			warmCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			_, _, _ = r.getScoreboard(warmCtx, true)
			cancel()
		}
	}
}

func (r *Relay) pumpUpstreamOnce(ctx context.Context, streamURL string) error {
	attemptCtx, attemptCancel := context.WithCancel(ctx)
	defer attemptCancel()

	req, err := http.NewRequestWithContext(attemptCtx, http.MethodGet, streamURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("x-projector-key", r.cfg.ProjectorKey)
	req.Header.Set("Accept", "text/event-stream")

	resp, err := r.sseClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			r.clearScoreboardCache()
		}
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	r.upstreamConnected.Store(true)
	log.Printf("[sse-relay] connected to upstream public stream for contest %q", r.cfg.ContestSlug)

	// Stall watchdog: cancels half-open TCP drops if no keepalive/data arrives for 75s.
	watchdog := time.AfterFunc(upstreamStallTimeout, attemptCancel)
	defer watchdog.Stop()

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 16*1024), maxUpstreamLineBytes)
	var eventType string
	var dataLines []string

	for scanner.Scan() {
		watchdog.Reset(upstreamStallTimeout)
		line := scanner.Text()
		if line == "" {
			if len(dataLines) > 0 {
				r.handleUpstreamFrame(eventType, strings.Join(dataLines, "\n"))
			}
			eventType = ""
			dataLines = dataLines[:0]
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if strings.HasPrefix(line, "event:") {
			eventType = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		} else if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	if attemptCtx.Err() != nil && ctx.Err() == nil {
		return errors.New("upstream SSE read stall timeout")
	}
	return nil
}

func (r *Relay) handleUpstreamFrame(eventType, data string) {
	if eventType == "ready" || eventType == "" {
		return
	}
	compactData, ok := sanitizePublicEvent(eventType, data)
	if !ok {
		r.eventsFiltered.Add(1)
		return
	}

	frame := make([]byte, 0, len(eventType)+len(compactData)+18)
	frame = append(frame, "event: "...)
	frame = append(frame, eventType...)
	frame = append(frame, "\ndata: "...)
	frame = append(frame, compactData...)
	frame = append(frame, "\n\n"...)

	r.Broadcast(frame)
	r.eventsRelayed.Add(1)

	if eventType == "scoreboard_delta" {
		// Coalesce onto single background warmer goroutine (zero goroutine storms!).
		select {
		case r.sbRefreshCh <- struct{}{}:
		default:
		}
	}
}

// Broadcast pushes a pre-encoded SSE frame non-blockingly across all 64 subscriber shards.
func (r *Relay) Broadcast(frame []byte) {
	var dropped int64
	for i := range r.shards {
		sh := &r.shards[i]
		sh.mu.RLock()
		for ch := range sh.clients {
			select {
			case ch <- frame:
			default:
				dropped++
			}
		}
		sh.mu.RUnlock()
	}
	if dropped > 0 {
		r.droppedFrames.Add(dropped)
	}
}

func (r *Relay) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", r.handleHealth)
	streamPath := fmt.Sprintf("/api/icpc/%s/stream", r.cfg.ContestSlug)
	sbPath := fmt.Sprintf("/api/icpc/%s/scoreboard", r.cfg.ContestSlug)
	mux.HandleFunc("GET "+streamPath, r.handleStream)
	mux.HandleFunc("OPTIONS "+streamPath, r.handleOptions)
	mux.HandleFunc("GET "+sbPath, r.handleScoreboard)
	mux.HandleFunc("OPTIONS "+sbPath, r.handleOptions)
	return mux
}

func (r *Relay) applyCORS(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", r.cfg.CorsOrigin)
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Cache-Control, If-None-Match")
}

func (r *Relay) handleOptions(w http.ResponseWriter, _ *http.Request) {
	r.applyCORS(w)
	w.WriteHeader(http.StatusNoContent)
}

func (r *Relay) handleHealth(w http.ResponseWriter, _ *http.Request) {
	r.sbMu.Lock()
	var ageMs int64 = -1
	if !r.sbCache.fetchedAt.IsZero() {
		ageMs = time.Since(r.sbCache.fetchedAt).Milliseconds()
	}
	r.sbMu.Unlock()

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":                   true,
		"mode":                 "sse-relay",
		"contestSlug":          r.cfg.ContestSlug,
		"upstreamConnected":    r.upstreamConnected.Load(),
		"activeClients":        r.activeClients.Load(),
		"maxClients":           r.cfg.MaxClients,
		"eventsRelayed":        r.eventsRelayed.Load(),
		"eventsFiltered":       r.eventsFiltered.Load(),
		"droppedFrames":        r.droppedFrames.Load(),
		"scoreboardCacheHits":  r.scoreboardHits.Load(),
		"scoreboardRefreshes":  r.scoreboardRefreshes.Load(),
		"scoreboardCacheAgeMs": ageMs,
	})
}

func (r *Relay) handleStream(w http.ResponseWriter, req *http.Request) {
	r.applyCORS(w)
	if _, ok := w.(http.Flusher); !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}

	cur := r.activeClients.Add(1)
	if int(cur) > r.cfg.MaxClients {
		r.activeClients.Add(-1)
		w.Header().Set("Retry-After", "5")
		http.Error(w, "spectator relay at capacity", http.StatusServiceUnavailable)
		return
	}

	shardIdx := r.clientSeq.Add(1) % numClientShards
	ch := make(chan []byte, clientQueueDepth)
	sh := &r.shards[shardIdx]
	sh.mu.Lock()
	sh.clients[ch] = struct{}{}
	sh.mu.Unlock()

	defer func() {
		sh.mu.Lock()
		delete(sh.clients, ch)
		sh.mu.Unlock()
		r.activeClients.Add(-1)
	}()

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	rc := http.NewResponseController(w)
	setWriteDeadline := func() {
		_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
	}

	readyFrame := fmt.Sprintf("retry: 3000\nevent: ready\ndata: {\"ok\":true,\"relay\":true,\"contestSlug\":%q,\"serverNowMs\":%d}\n\n",
		r.cfg.ContestSlug, time.Now().UnixMilli())
	setWriteDeadline()
	if _, err := io.WriteString(w, readyFrame); err != nil {
		return
	}
	if err := rc.Flush(); err != nil {
		return
	}

	keepalive := time.NewTicker(keepaliveInterval)
	defer keepalive.Stop()

	for {
		select {
		case <-req.Context().Done():
			return
		case frame := <-ch:
			setWriteDeadline()
			if _, err := w.Write(frame); err != nil {
				return
			}
			if err := rc.Flush(); err != nil {
				return
			}
		case <-keepalive.C:
			setWriteDeadline()
			if _, err := io.WriteString(w, ": keepalive\n\n"); err != nil {
				return
			}
			if err := rc.Flush(); err != nil {
				return
			}
		}
	}
}

func (r *Relay) handleScoreboard(w http.ResponseWriter, req *http.Request) {
	r.applyCORS(w)
	body, etag, err := r.getScoreboard(req.Context(), false)
	if err != nil {
		http.Error(w, "upstream scoreboard unavailable", http.StatusBadGateway)
		return
	}
	if etag != "" {
		w.Header().Set("ETag", etag)
		if etagMatches(req.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=2, stale-while-revalidate=5")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

func (r *Relay) clearScoreboardCache() {
	r.sbMu.Lock()
	r.sbCache = cachedScoreboard{}
	r.sbMu.Unlock()
}

func (r *Relay) getScoreboard(ctx context.Context, forceRefresh bool) ([]byte, string, error) {
	r.sbMu.Lock()
	now := time.Now()
	if !forceRefresh && len(r.sbCache.body) > 0 {
		if now.Sub(r.sbCache.fetchedAt) < r.cfg.ScoreboardCacheTTL {
			body, etag := r.sbCache.body, r.sbCache.etag
			r.sbMu.Unlock()
			r.scoreboardHits.Add(1)
			return body, etag, nil
		}
		// Short error-cooldown window prevents 10k spectators from hammering a struggling upstream.
		if !r.sbCache.lastErrorAt.IsZero() && now.Sub(r.sbCache.lastErrorAt) < errorRetryCooldown && now.Sub(r.sbCache.fetchedAt) < staleErrorMaxAge {
			body, etag := r.sbCache.body, r.sbCache.etag
			r.sbMu.Unlock()
			r.scoreboardHits.Add(1)
			return body, etag, nil
		}
	}
	if r.sbInFlight {
		waitCh := make(chan error, 1)
		r.sbWaiters = append(r.sbWaiters, waitCh)
		r.sbMu.Unlock()
		select {
		case <-ctx.Done():
			return nil, "", ctx.Err()
		case err := <-waitCh:
			r.sbMu.Lock()
			body, etag, fetchedAt := r.sbCache.body, r.sbCache.etag, r.sbCache.fetchedAt
			r.sbMu.Unlock()
			if err == nil && len(body) > 0 {
				return body, etag, nil
			}
			if len(body) > 0 && time.Since(fetchedAt) < staleErrorMaxAge {
				return body, etag, nil
			}
			if err == nil {
				err = errors.New("scoreboard snapshot unavailable")
			}
			return nil, "", err
		}
	}
	r.sbInFlight = true
	prevETag := r.sbCache.etag
	r.sbMu.Unlock()

	// Detach upstream fetch from the first spectator's request context so one client disconnect
	// never fails all other singleflight waiters.
	r.baseCtxMu.RLock()
	parent := r.baseCtx
	r.baseCtxMu.RUnlock()
	fetchCtx, cancel := context.WithTimeout(parent, 8*time.Second)
	body, etag, statusCode, err := r.fetchUpstreamScoreboard(fetchCtx, prevETag)
	cancel()

	r.sbMu.Lock()
	if err == nil {
		r.scoreboardRefreshes.Add(1)
		if len(body) > 0 {
			r.sbCache.body = body
			r.sbCache.etag = etag
		}
		if len(r.sbCache.body) > 0 {
			r.sbCache.fetchedAt = time.Now()
			r.sbCache.lastErrorAt = time.Time{}
		}
	} else {
		// Revoked/invalid projector key or missing contest: purge cached snapshot immediately!
		if statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden || statusCode == http.StatusNotFound {
			r.sbCache = cachedScoreboard{}
		} else {
			r.sbCache.lastErrorAt = time.Now()
		}
	}
	waiters := r.sbWaiters
	r.sbWaiters = nil
	r.sbInFlight = false
	outBody := r.sbCache.body
	outETag := r.sbCache.etag
	fetchedAt := r.sbCache.fetchedAt
	r.sbMu.Unlock()

	for _, wch := range waiters {
		wch <- err
	}
	if err == nil && len(outBody) > 0 {
		return outBody, outETag, nil
	}
	if len(outBody) > 0 && time.Since(fetchedAt) < staleErrorMaxAge {
		return outBody, outETag, nil
	}
	if err == nil {
		err = errors.New("scoreboard snapshot unavailable")
	}
	return nil, "", err
}

func (r *Relay) fetchUpstreamScoreboard(ctx context.Context, prevETag string) ([]byte, string, int, error) {
	sbURL := fmt.Sprintf("%s/api/icpc/%s/scoreboard", r.cfg.UpstreamURL, url.PathEscape(r.cfg.ContestSlug))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sbURL, nil)
	if err != nil {
		return nil, "", 0, err
	}
	req.Header.Set("x-projector-key", r.cfg.ProjectorKey)
	if prevETag != "" {
		req.Header.Set("If-None-Match", prevETag)
	}
	resp, err := r.httpClient.Do(req)
	if err != nil {
		return nil, "", 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return nil, prevETag, resp.StatusCode, nil
	}
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, "", resp.StatusCode, fmt.Errorf("upstream scoreboard HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxScoreboardBodyBytes+1))
	if err != nil {
		return nil, "", resp.StatusCode, err
	}
	if len(raw) > maxScoreboardBodyBytes {
		return nil, "", resp.StatusCode, errors.New("upstream scoreboard exceeded size cap")
	}
	return raw, resp.Header.Get("ETag"), resp.StatusCode, nil
}

// CloseIdleConnections cleans up HTTP connections on shutdown.
func (r *Relay) CloseIdleConnections() {
	r.httpClient.CloseIdleConnections()
	r.sseClient.CloseIdleConnections()
}

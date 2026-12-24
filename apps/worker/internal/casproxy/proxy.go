package casproxy

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
)

const (
	authCacheTTL            = 15 * time.Second
	authForceRefreshMinGap  = 1 * time.Second // prevent refresh thundering herd on unknown/new hashes
	maxAuthCacheEntries     = 256
	maxPrewarmBodyBytes     = 4 * 1024 * 1024  // 4 MiB prewarm JSON cap
	maxJSONRequestBodyBytes = 1 * 1024 * 1024  // 1 MiB JSON request body cap
	maxFetchBatchHashes     = 4096             // DoS cap on requested hashes per fetch-batch
	maxManifestPackOutBytes = 16 * 1024 * 1024 // 16 MiB uncompressed chunk per manifest-pack response
	maxBatchOutBytes        = cas.MaxBatchBytes
	upstreamFetchTimeout    = 60 * time.Second
)

// Stats snapshots live cache and deduplication telemetry for /healthz and tests.
type Stats struct {
	Upstream              string `json:"upstream"`
	CasHits               uint64 `json:"casHits"`
	CasMisses             uint64 `json:"casMisses"`
	UpstreamBlobFetches   uint64 `json:"upstreamBlobFetches"`
	SingleflightCoalesced uint64 `json:"singleflightCoalesced"`
}

type prewarmTarget struct {
	ContestID      string   `json:"contestId"`
	ProblemID      string   `json:"problemId"`
	Letter         string   `json:"letter"`
	ManifestSha256 string   `json:"manifestSha256"`
	OrderedHashes  []string `json:"orderedHashes"`
}

type prewarmPayload struct {
	OK      bool            `json:"ok"`
	Targets []prewarmTarget `json:"targets"`
}

type authScope struct {
	fetchedAt       time.Time
	allowedContests map[string]struct{}
	allowedHashes   map[string]struct{}
	hashesByContest map[string]map[string]struct{} // contestID -> allowed hash set
	manifestOrdered map[string][]string            // key: contestID + ":" + manifestSha256
}

type flightCall struct {
	done   chan struct{}
	status int
	err    error
}

// Proxy is a lightweight LAN CAS pull-through cache & worker reverse proxy.
// Campus workers point `--arenas http://<lan-proxy>:8090,https://judge.psutacm.com`
// so every problem package is downloaded from the cloud VPS at most ONCE per SHA-256
// and fanned out to all lab machines at 1 Gbps LAN speeds, while preserving strict
// per-worker bearer token and contest-scope authorization.
type Proxy struct {
	upstreamURL  *url.URL
	store        *cas.Store
	httpClient   *http.Client
	reverseProxy *httputil.ReverseProxy
	baseCtx      context.Context

	authMu        sync.RWMutex
	authByToken   map[string]*authScope
	authFlightsMu sync.Mutex
	authFlights   map[string]*flightCall

	blobFlightsMu sync.Mutex
	blobFlights   map[string]*flightCall

	casHits               atomic.Uint64
	casMisses             atomic.Uint64
	upstreamBlobFetches   atomic.Uint64
	singleflightCoalesced atomic.Uint64
}

// New creates a LAN CAS Pull-Proxy backed by `store` and forwarding upstream to `upstreamRawURL`.
func New(baseCtx context.Context, upstreamRawURL string, store *cas.Store) (*Proxy, error) {
	if store == nil {
		return nil, errors.New("cas store is required")
	}
	trimmed := strings.TrimRight(strings.TrimSpace(upstreamRawURL), "/")
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("invalid upstream URL %q (must be http:// or https://)", upstreamRawURL)
	}
	if baseCtx == nil {
		baseCtx = context.Background()
	}

	transport := &http.Transport{
		MaxIdleConns:        64,
		MaxIdleConnsPerHost: 32,
		IdleConnTimeout:     90 * time.Second,
	}

	// Use ReverseProxy.Rewrite to strip untrusted LAN forwarding headers before setting X-Forwarded-*.
	rp := &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.Header.Del("X-Forwarded-For")
			pr.Out.Header.Del("X-Forwarded-Host")
			pr.Out.Header.Del("X-Forwarded-Proto")
			pr.Out.Header.Del("X-Real-IP")
			pr.Out.Header.Del("Forwarded")
			pr.SetURL(u)
			pr.SetXForwarded()
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, proxyErr error) {
			if errors.Is(proxyErr, context.Canceled) {
				return
			}
			log.Printf("[cas-proxy] upstream proxy error on %s %s: %v", r.Method, r.URL.Path, proxyErr)
			http.Error(w, "upstream arena unreachable", http.StatusBadGateway)
		},
	}

	return &Proxy{
		upstreamURL:  u,
		store:        store,
		httpClient:   &http.Client{Transport: transport, Timeout: upstreamFetchTimeout},
		reverseProxy: rp,
		baseCtx:      baseCtx,
		authByToken:  make(map[string]*authScope),
		authFlights:  make(map[string]*flightCall),
		blobFlights:  make(map[string]*flightCall),
	}, nil
}

// Stats returns current telemetry counters.
func (p *Proxy) Stats() Stats {
	return Stats{
		Upstream:              p.upstreamURL.String(),
		CasHits:               p.casHits.Load(),
		CasMisses:             p.casMisses.Load(),
		UpstreamBlobFetches:   p.upstreamBlobFetches.Load(),
		SingleflightCoalesced: p.singleflightCoalesced.Load(),
	}
}

// Handler returns the http.Handler serving /healthz, accelerated /api/cas/* endpoints,
// and restricted reverse-proxying ONLY for /api/judge-workers/* and /api/cas/* (404 elsewhere).
func (p *Proxy) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", p.handleHealthz)
	mux.HandleFunc("/api/judge-workers/prewarm", p.handlePrewarmPassThrough)
	mux.Handle("/api/judge-workers/", p.reverseProxy)
	mux.HandleFunc("/api/cas/objects/", p.handleGetObject)
	mux.HandleFunc("/api/cas/manifest-pack", p.handleManifestPack)
	mux.HandleFunc("/api/cas/fetch-batch", p.handleFetchBatch)
	mux.Handle("/api/cas/", p.reverseProxy)
	mux.HandleFunc("/", http.NotFound)
	return mux
}

func (p *Proxy) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(struct {
		OK bool `json:"ok"`
		Stats
	}{
		OK:    true,
		Stats: p.Stats(),
	})
}

func tokenKey(authHeader string) string {
	sum := sha256.Sum256([]byte(authHeader))
	return hex.EncodeToString(sum[:])
}

func (p *Proxy) ingestPrewarmScope(tKey string, payload prewarmPayload) *authScope {
	scope := &authScope{
		fetchedAt:       time.Now(),
		allowedContests: make(map[string]struct{}),
		allowedHashes:   make(map[string]struct{}),
		hashesByContest: make(map[string]map[string]struct{}),
		manifestOrdered: make(map[string][]string),
	}
	for _, t := range payload.Targets {
		var contestSet map[string]struct{}
		if t.ContestID != "" {
			scope.allowedContests[t.ContestID] = struct{}{}
			contestSet = scope.hashesByContest[t.ContestID]
			if contestSet == nil {
				contestSet = make(map[string]struct{})
				scope.hashesByContest[t.ContestID] = contestSet
			}
		}
		if cas.ValidHash(t.ManifestSha256) {
			scope.allowedHashes[t.ManifestSha256] = struct{}{}
			if contestSet != nil {
				contestSet[t.ManifestSha256] = struct{}{}
			}
		}
		ordered := make([]string, 0, len(t.OrderedHashes))
		for _, h := range t.OrderedHashes {
			if cas.ValidHash(h) {
				scope.allowedHashes[h] = struct{}{}
				if contestSet != nil {
					contestSet[h] = struct{}{}
				}
				ordered = append(ordered, h)
			}
		}
		if t.ContestID != "" && cas.ValidHash(t.ManifestSha256) && len(ordered) > 0 {
			scope.manifestOrdered[t.ContestID+":"+t.ManifestSha256] = ordered
		}
	}

	p.authMu.Lock()
	if _, exists := p.authByToken[tKey]; !exists && len(p.authByToken) >= maxAuthCacheEntries {
		var oldestKey string
		var oldestTime time.Time
		for k, v := range p.authByToken {
			if oldestKey == "" || v.fetchedAt.Before(oldestTime) {
				oldestKey = k
				oldestTime = v.fetchedAt
			}
		}
		if oldestKey != "" {
			delete(p.authByToken, oldestKey)
		}
	}
	p.authByToken[tKey] = scope
	p.authMu.Unlock()
	return scope
}

// verifyAuth returns the caller's authorized contest/hash scope verified against upstream Arena.
// Never serves cached scopes past authCacheTTL; coalesces concurrent refreshes (including forceRefresh)
// and propagates exact upstream HTTP status (e.g., 502/503/504 for failover vs 401/403 for auth).
func (p *Proxy) verifyAuth(ctx context.Context, authHeader string, forceRefresh bool) (*authScope, int, error) {
	if !strings.HasPrefix(strings.TrimSpace(authHeader), "Bearer ") {
		return nil, http.StatusUnauthorized, errors.New("missing bearer authorization")
	}
	tKey := tokenKey(authHeader)

	p.authMu.RLock()
	cached := p.authByToken[tKey]
	p.authMu.RUnlock()
	if cached != nil {
		age := time.Since(cached.fetchedAt)
		if !forceRefresh && age < authCacheTTL {
			return cached, http.StatusOK, nil
		}
		// Debounce forceRefresh storms (e.g., repeated ad-hoc submission blob requests).
		if forceRefresh && age < authForceRefreshMinGap {
			return cached, http.StatusOK, nil
		}
	}

	p.authFlightsMu.Lock()
	if call, ok := p.authFlights[tKey]; ok {
		p.authFlightsMu.Unlock()
		select {
		case <-call.done:
		case <-ctx.Done():
			return nil, 0, ctx.Err()
		}
		if call.err != nil {
			st := call.status
			if st < 100 {
				st = http.StatusBadGateway
			}
			return nil, st, call.err
		}
		p.authMu.RLock()
		refreshed := p.authByToken[tKey]
		p.authMu.RUnlock()
		if refreshed != nil {
			return refreshed, http.StatusOK, nil
		}
		return nil, http.StatusBadGateway, errors.New("authorization refresh failed")
	}
	call := &flightCall{done: make(chan struct{})}
	p.authFlights[tKey] = call
	p.authFlightsMu.Unlock()

	status := http.StatusBadGateway
	var scope *authScope
	fetchErr := func() error {
		reqCtx, cancel := context.WithTimeout(p.baseCtx, 15*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, p.upstreamURL.String()+"/api/judge-workers/prewarm", nil)
		if err != nil {
			status = http.StatusInternalServerError
			return err
		}
		req.Header.Set("Authorization", authHeader)
		resp, err := p.httpClient.Do(req)
		if err != nil {
			status = http.StatusBadGateway
			return err
		}
		defer resp.Body.Close()
		status = resp.StatusCode
		body, err := io.ReadAll(io.LimitReader(resp.Body, maxPrewarmBodyBytes+1))
		if err != nil {
			status = http.StatusBadGateway
			return err
		}
		if len(body) > maxPrewarmBodyBytes {
			status = http.StatusBadGateway
			return errors.New("upstream prewarm auth response exceeded 4 MiB safety limit")
		}
		if resp.StatusCode >= 400 {
			if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
				p.authMu.Lock()
				delete(p.authByToken, tKey)
				p.authMu.Unlock()
			}
			return fmt.Errorf("upstream auth rejected (%d)", resp.StatusCode)
		}
		var parsed prewarmPayload
		if err := json.Unmarshal(body, &parsed); err != nil || !parsed.OK {
			status = http.StatusBadGateway
			return errors.New("invalid prewarm auth response")
		}
		scope = p.ingestPrewarmScope(tKey, parsed)
		return nil
	}()

	call.err = fetchErr
	call.status = status
	p.authFlightsMu.Lock()
	if p.authFlights[tKey] == call {
		delete(p.authFlights, tKey)
	}
	p.authFlightsMu.Unlock()
	close(call.done)

	if fetchErr != nil {
		if status < 100 {
			status = http.StatusBadGateway
		}
		return nil, status, fetchErr
	}
	return scope, http.StatusOK, nil
}

// handlePrewarmPassThrough proxies GET /api/judge-workers/prewarm directly to upstream
// and passively populates authByToken so subsequent manifest-pack/fetch-batch calls require zero extra auth RTT.
func (p *Proxy) handlePrewarmPassThrough(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	authHeader := r.Header.Get("Authorization")
	targetURL := p.upstreamURL.String() + "/api/judge-workers/prewarm"
	if r.URL.RawQuery != "" {
		targetURL += "?" + r.URL.RawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
	if err != nil {
		http.Error(w, "bad upstream request", http.StatusInternalServerError)
		return
	}
	if authHeader != "" {
		req.Header.Set("Authorization", authHeader)
	}
	if peerURL := strings.TrimSpace(r.Header.Get("X-Pxl-Peer-Url")); peerURL != "" {
		req.Header.Set("X-Pxl-Peer-Url", peerURL)
	}
	if peerSite := strings.TrimSpace(r.Header.Get("X-Pxl-Peer-Site")); peerSite != "" {
		req.Header.Set("X-Pxl-Peer-Site", peerSite)
	}
	resp, err := p.httpClient.Do(req)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		http.Error(w, "upstream arena unreachable", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxPrewarmBodyBytes+1))
	if err != nil {
		http.Error(w, "failed reading upstream prewarm response", http.StatusBadGateway)
		return
	}
	if len(body) > maxPrewarmBodyBytes {
		http.Error(w, "upstream prewarm response exceeded 4 MiB safety limit", http.StatusBadGateway)
		return
	}
	if resp.StatusCode == http.StatusOK && strings.HasPrefix(strings.TrimSpace(authHeader), "Bearer ") {
		var parsed prewarmPayload
		if json.Unmarshal(body, &parsed) == nil && parsed.OK {
			p.ingestPrewarmScope(tokenKey(authHeader), parsed)
		}
	} else if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		p.authMu.Lock()
		delete(p.authByToken, tokenKey(authHeader))
		p.authMu.Unlock()
	}

	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	} else {
		w.Header().Set("Content-Type", "application/json")
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(body)
}

// ensureBlobsCached guarantees every SHA-256 hash in `hashes` is stored locally in NVMe CAS,
// using per-hash singleflight batching so 10+ concurrent workers asking for the same or overlapping
// blobs trigger AT MOST ONE upstream fetch per unique SHA-256 hash.
func (p *Proxy) ensureBlobsCached(ctx context.Context, authHeader, contestID string, hashes []string) error {
	missing := p.store.Missing(hashes)
	if len(missing) == 0 {
		return nil
	}

	var toFetch []string
	waitSet := make(map[*flightCall]struct{})

	p.blobFlightsMu.Lock()
	for _, h := range missing {
		if p.store.Has(h) {
			continue
		}
		if existing, ok := p.blobFlights[h]; ok {
			waitSet[existing] = struct{}{}
			p.singleflightCoalesced.Add(1)
			continue
		}
		toFetch = append(toFetch, h)
	}

	var myCall *flightCall
	if len(toFetch) > 0 {
		myCall = &flightCall{done: make(chan struct{})}
		for _, h := range toFetch {
			p.blobFlights[h] = myCall
		}
	}
	p.blobFlightsMu.Unlock()

	if myCall != nil {
		p.casMisses.Add(uint64(len(toFetch)))
		fetchErr := p.fetchBatchFromUpstream(authHeader, contestID, toFetch)
		myCall.err = fetchErr
		p.blobFlightsMu.Lock()
		for _, h := range toFetch {
			if p.blobFlights[h] == myCall {
				delete(p.blobFlights, h)
			}
		}
		p.blobFlightsMu.Unlock()
		close(myCall.done)
		if fetchErr != nil {
			return fetchErr
		}
	}

	for wc := range waitSet {
		select {
		case <-wc.done:
			if wc.err != nil {
				return wc.err
			}
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

// fetchBatchFromUpstream pulls missing blobs from upstream POST /api/cas/fetch-batch in chunks
// (bisecting cleanly on HTTP 413 Payload Too Large so >32 MiB problems sync reliably!).
func (p *Proxy) fetchBatchFromUpstream(authHeader, contestID string, hashes []string) error {
	const chunkSize = 128
	for start := 0; start < len(hashes); start += chunkSize {
		end := start + chunkSize
		if end > len(hashes) {
			end = len(hashes)
		}
		if err := p.fetchChunkAdaptive(authHeader, contestID, hashes[start:end]); err != nil {
			return err
		}
	}
	return nil
}

func (p *Proxy) fetchChunkAdaptive(authHeader, contestID string, chunk []string) error {
	if len(chunk) == 0 {
		return nil
	}
	reqMap := map[string]any{
		"hashes": chunk,
	}
	if contestID != "" {
		reqMap["contestId"] = contestID
	}
	payload, err := json.Marshal(reqMap)
	if err != nil {
		return err
	}

	reqCtx, cancel := context.WithTimeout(p.baseCtx, upstreamFetchTimeout)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, p.upstreamURL.String()+"/api/cas/fetch-batch", bytes.NewReader(payload))
	if err != nil {
		cancel()
		return err
	}
	req.Header.Set("Authorization", authHeader)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept-Encoding", "identity")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		cancel()
		return fmt.Errorf("upstream fetch-batch failed: %w", err)
	}
	defer func() {
		_ = resp.Body.Close()
		cancel()
	}()

	// Upstream Arena enforces a 32 MiB per-batch cap and returns 413 when a chunk exceeds it:
	// bisect recursively (or pull single object directly if len == 1).
	if resp.StatusCode == http.StatusRequestEntityTooLarge {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
		cancel()
		if len(chunk) > 1 {
			mid := len(chunk) / 2
			if err := p.fetchChunkAdaptive(authHeader, contestID, chunk[:mid]); err != nil {
				return err
			}
			return p.fetchChunkAdaptive(authHeader, contestID, chunk[mid:])
		}
		return p.fetchSingleObjectDirect(authHeader, contestID, chunk[0])
	}

	if resp.StatusCode >= 400 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("upstream fetch-batch (%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	enc := resp.Header.Get("X-Pxl-Cas-Compression")
	if enc == "" {
		enc = resp.Header.Get("X-Cas-Encoding")
	}
	if enc == "" {
		enc = resp.Header.Get("Content-Encoding")
	}
	stored, err := p.store.UnpackBatchReader(io.LimitReader(resp.Body, cas.MaxBatchBytes+1), enc)
	if err != nil {
		return fmt.Errorf("unpack upstream fetch-batch: %w", err)
	}
	p.upstreamBlobFetches.Add(uint64(stored))
	return nil
}

func (p *Proxy) fetchSingleObjectDirect(authHeader, contestID, hash string) error {
	reqCtx, cancel := context.WithTimeout(p.baseCtx, upstreamFetchTimeout)
	defer cancel()
	targetURL := p.upstreamURL.String() + "/api/cas/objects/" + hash
	if contestID != "" {
		targetURL += "?contestId=" + url.QueryEscape(contestID)
	}
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", authHeader)
	resp, err := p.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("upstream object %s returned %d", hash, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, cas.MaxObjectBytes+1))
	if err != nil {
		return err
	}
	if int64(len(body)) > cas.MaxObjectBytes {
		return errors.New("upstream cas object exceeds safety cap")
	}
	if _, err := p.store.Put(body, hash); err != nil {
		return err
	}
	p.upstreamBlobFetches.Add(1)
	return nil
}

func (p *Proxy) handleGetObject(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	hash := strings.TrimPrefix(r.URL.Path, "/api/cas/objects/")
	if !cas.ValidHash(hash) {
		http.Error(w, "invalid sha256 hash", http.StatusBadRequest)
		return
	}
	authHeader := r.Header.Get("Authorization")
	scope, status, err := p.verifyAuth(r.Context(), authHeader, false)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if status < 100 {
			status = http.StatusBadGateway
		}
		http.Error(w, err.Error(), status)
		return
	}

	contestID := strings.TrimSpace(r.URL.Query().Get("contestId"))
	isAllowed := func(s *authScope) bool {
		if contestID != "" {
			set := s.hashesByContest[contestID]
			if set == nil {
				return false
			}
			_, ok := set[hash]
			return ok
		}
		_, ok := s.allowedHashes[hash]
		return ok
	}

	if !isAllowed(scope) {
		if refreshed, _, rErr := p.verifyAuth(r.Context(), authHeader, true); rErr == nil && refreshed != nil {
			scope = refreshed
		}
	}
	if !isAllowed(scope) {
		// Not in prewarm allowlist (e.g., ad-hoc submission blob or unauthorized hash): delegate to upstream.
		p.reverseProxy.ServeHTTP(w, r)
		return
	}

	if !p.store.Has(hash) {
		if err := p.fetchSingleObjectSingleflight(r.Context(), authHeader, contestID, hash); err != nil {
			if r.Context().Err() != nil {
				return
			}
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
	} else {
		p.casHits.Add(1)
	}

	etag := `"` + hash + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("Vary", "Authorization")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	if inm := strings.TrimSpace(r.Header.Get("If-None-Match")); inm == etag || inm == hash || inm == "W/"+etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	data, err := p.store.Get(hash)
	if err != nil {
		http.Error(w, "cas object unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", fmt.Sprintf("%d", len(data)))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodGet {
		_, _ = w.Write(data)
	}
}

func (p *Proxy) fetchSingleObjectSingleflight(ctx context.Context, authHeader, contestID, hash string) error {
	p.blobFlightsMu.Lock()
	if p.store.Has(hash) {
		p.blobFlightsMu.Unlock()
		p.casHits.Add(1)
		return nil
	}
	if existing, ok := p.blobFlights[hash]; ok {
		p.singleflightCoalesced.Add(1)
		p.blobFlightsMu.Unlock()
		select {
		case <-existing.done:
			return existing.err
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	call := &flightCall{done: make(chan struct{})}
	p.blobFlights[hash] = call
	p.blobFlightsMu.Unlock()

	p.casMisses.Add(1)
	fetchErr := p.fetchSingleObjectDirect(authHeader, contestID, hash)

	call.err = fetchErr
	p.blobFlightsMu.Lock()
	if p.blobFlights[hash] == call {
		delete(p.blobFlights, hash)
	}
	p.blobFlightsMu.Unlock()
	close(call.done)
	return fetchErr
}

func (p *Proxy) handleManifestPack(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, maxJSONRequestBodyBytes+1))
	if err != nil || len(rawBody) > maxJSONRequestBodyBytes {
		http.Error(w, "invalid or oversized request body", http.StatusBadRequest)
		return
	}

	var reqBody struct {
		ContestID        string `json:"contestId"`
		ManifestSha256   string `json:"manifestSha256"`
		HaveBitsetBase64 string `json:"haveBitsetBase64"`
		Compression      string `json:"compression"`
	}
	if err := json.Unmarshal(rawBody, &reqBody); err != nil || reqBody.ContestID == "" || !cas.ValidHash(reqBody.ManifestSha256) {
		http.Error(w, "invalid manifest-pack request", http.StatusBadRequest)
		return
	}

	authHeader := r.Header.Get("Authorization")
	scope, status, err := p.verifyAuth(r.Context(), authHeader, false)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if status < 100 {
			status = http.StatusBadGateway
		}
		http.Error(w, err.Error(), status)
		return
	}

	manifestKey := reqBody.ContestID + ":" + reqBody.ManifestSha256
	ordered, ok := scope.manifestOrdered[manifestKey]
	if !ok {
		if refreshed, _, rErr := p.verifyAuth(r.Context(), authHeader, true); rErr == nil && refreshed != nil {
			scope = refreshed
			ordered, ok = scope.manifestOrdered[manifestKey]
		}
	}
	if !ok {
		r.Body = io.NopCloser(bytes.NewReader(rawBody))
		r.ContentLength = int64(len(rawBody))
		p.reverseProxy.ServeHTTP(w, r)
		return
	}

	var haveBits []byte
	if reqBody.HaveBitsetBase64 != "" {
		decoded, decErr := base64.StdEncoding.DecodeString(reqBody.HaveBitsetBase64)
		if decErr != nil {
			http.Error(w, "invalid haveBitsetBase64", http.StatusBadRequest)
			return
		}
		haveBits = decoded
	}

	var wanted []string
	for i, h := range ordered {
		byteIdx := i >> 3
		hasBit := byteIdx < len(haveBits) && (haveBits[byteIdx]&(1<<(uint(i)&7))) != 0
		if !hasBit {
			wanted = append(wanted, h)
		}
	}
	if len(wanted) == 0 {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	preHitCount := 0
	for _, h := range wanted {
		if p.store.Has(h) {
			preHitCount++
		}
	}
	if err := p.ensureBlobsCached(r.Context(), authHeader, reqBody.ContestID, wanted); err != nil {
		if r.Context().Err() != nil {
			return
		}
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if preHitCount > 0 {
		p.casHits.Add(uint64(preHitCount))
	}

	useGzip := strings.ToLower(strings.TrimSpace(reqBody.Compression)) != "none"
	p.streamPackedBlobs(w, wanted, maxManifestPackOutBytes, useGzip, true)
}

func (p *Proxy) handleFetchBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, maxJSONRequestBodyBytes+1))
	if err != nil || len(rawBody) > maxJSONRequestBodyBytes {
		http.Error(w, "invalid or oversized request body", http.StatusBadRequest)
		return
	}

	var reqBody struct {
		ContestID   string   `json:"contestId"`
		Hashes      []string `json:"hashes"`
		Compression string   `json:"compression"`
	}
	if err := json.Unmarshal(rawBody, &reqBody); err != nil || len(reqBody.Hashes) == 0 || len(reqBody.Hashes) > maxFetchBatchHashes {
		http.Error(w, "invalid fetch-batch request", http.StatusBadRequest)
		return
	}

	authHeader := r.Header.Get("Authorization")
	scope, status, err := p.verifyAuth(r.Context(), authHeader, false)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if status < 100 {
			status = http.StatusBadGateway
		}
		http.Error(w, err.Error(), status)
		return
	}

	allAuthorized := func(s *authScope) bool {
		var contestSet map[string]struct{}
		if reqBody.ContestID != "" {
			if _, ok := s.allowedContests[reqBody.ContestID]; !ok {
				return false
			}
			contestSet = s.hashesByContest[reqBody.ContestID]
			if contestSet == nil {
				return false
			}
		}
		for _, h := range reqBody.Hashes {
			if !cas.ValidHash(h) {
				return false
			}
			if contestSet != nil {
				if _, ok := contestSet[h]; !ok {
					return false
				}
			} else if _, ok := s.allowedHashes[h]; !ok {
				return false
			}
		}
		return true
	}

	if !allAuthorized(scope) {
		if refreshed, _, rErr := p.verifyAuth(r.Context(), authHeader, true); rErr == nil && refreshed != nil {
			scope = refreshed
		}
	}
	if !allAuthorized(scope) {
		r.Body = io.NopCloser(bytes.NewReader(rawBody))
		r.ContentLength = int64(len(rawBody))
		p.reverseProxy.ServeHTTP(w, r)
		return
	}

	seen := make(map[string]struct{}, len(reqBody.Hashes))
	uniqueHashes := make([]string, 0, len(reqBody.Hashes))
	preHitCount := 0
	for _, h := range reqBody.Hashes {
		if _, dup := seen[h]; dup {
			continue
		}
		seen[h] = struct{}{}
		uniqueHashes = append(uniqueHashes, h)
		if p.store.Has(h) {
			preHitCount++
		}
	}

	if err := p.ensureBlobsCached(r.Context(), authHeader, reqBody.ContestID, uniqueHashes); err != nil {
		if r.Context().Err() != nil {
			return
		}
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if preHitCount > 0 {
		p.casHits.Add(uint64(preHitCount))
	}

	useGzip := strings.ToLower(strings.TrimSpace(reqBody.Compression)) != "none"
	p.streamPackedBlobs(w, uniqueHashes, maxBatchOutBytes, useGzip, false)
}

// streamPackedBlobs streams binary CAS frames directly to `w` (or gzip.NewWriter(w)) without
// double-buffering 128 MiB in RAM. When allowPartialChunk is false (fetch-batch), exceeding
// maxUncompressed returns 413 rather than silently truncating requested hashes.
func (p *Proxy) streamPackedBlobs(
	w http.ResponseWriter,
	hashes []string,
	maxUncompressed int,
	useGzip bool,
	allowPartialChunk bool,
) {
	type packItem struct {
		hash    string
		rawHash [32]byte
		path    string
		size    int64
	}
	selected := make([]packItem, 0, len(hashes))
	var totalBytes int64

	for _, h := range hashes {
		objPath, err := p.store.ObjectPath(h)
		if err != nil {
			continue
		}
		// Refresh in-memory LRU recency before reading size so concurrent PruneLRU() protects it.
		p.store.Touch(h)
		size, ok := p.store.Size(h)
		if !ok {
			info, sErr := os.Stat(objPath)
			if sErr != nil {
				continue
			}
			size = info.Size()
		}
		rawHashBytes, err := hex.DecodeString(h)
		if err != nil || len(rawHashBytes) != 32 {
			continue
		}
		frameLen := int64(36) + size
		if len(selected) > 0 && totalBytes+frameLen > int64(maxUncompressed) {
			if !allowPartialChunk {
				http.Error(w, "requested CAS batch exceeds 64 MiB limit; split hashes into smaller batches", http.StatusRequestEntityTooLarge)
				return
			}
			break
		}
		var item packItem
		item.hash = h
		copy(item.rawHash[:], rawHashBytes)
		item.path = objPath
		item.size = size
		selected = append(selected, item)
		totalBytes += frameLen
	}

	// Never return 204 when caller asked for hashes and none were available on disk/upstream!
	if len(selected) == 0 {
		http.Error(w, "requested CAS objects unavailable", http.StatusServiceUnavailable)
		return
	}

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Vary", "Authorization")
	if allowPartialChunk {
		remaining := len(hashes) - len(selected)
		if remaining < 0 {
			remaining = 0
		}
		w.Header().Set("X-Pxl-Cas-Remaining", fmt.Sprintf("%d", remaining))
	}

	var dst io.Writer = w
	var gz *gzip.Writer
	if useGzip {
		w.Header().Set("X-Pxl-Cas-Compression", "gzip")
		w.WriteHeader(http.StatusOK)
		gz = gzip.NewWriter(w)
		dst = gz
	} else {
		w.Header().Set("X-Pxl-Cas-Compression", "none")
		w.Header().Set("Content-Length", fmt.Sprintf("%d", totalBytes))
		w.WriteHeader(http.StatusOK)
	}

	var hdr [36]byte
	var streamFailed bool
	var serverReadErr bool
	for _, it := range selected {
		f, err := os.Open(it.path)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				p.store.Invalidate(it.hash)
			}
			log.Printf("[cas-proxy] stream open failed for %s: %v", it.hash, err)
			streamFailed = true
			serverReadErr = true
			break
		}
		copy(hdr[0:32], it.rawHash[:])
		binary.BigEndian.PutUint32(hdr[32:36], uint32(it.size))
		if _, err := dst.Write(hdr[:]); err != nil {
			_ = f.Close()
			streamFailed = true
			break
		}
		if _, copyErr := io.CopyN(dst, f, it.size); copyErr != nil {
			_ = f.Close()
			streamFailed = true
			if errors.Is(copyErr, io.EOF) || errors.Is(copyErr, io.ErrUnexpectedEOF) {
				serverReadErr = true
			}
			break
		}
		_ = f.Close()
	}

	if streamFailed {
		// Do NOT call gz.Close() on failure — emitting a valid gzip trailer over a truncated
		// batch would make the client think the batch completed cleanly with missing blobs!
		if serverReadErr {
			panic(http.ErrAbortHandler)
		}
		return
	}
	if gz != nil {
		_ = gz.Close()
	}
}

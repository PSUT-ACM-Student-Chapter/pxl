package clustersync

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
)

const (
	defaultActiveInterval  = 500 * time.Millisecond
	defaultIdleInterval    = 3 * time.Second
	defaultMerkleInterval  = 60 * time.Second
	defaultMaxBackoff      = 15 * time.Second
	defaultCasRetryBase    = 5 * time.Second
	defaultCasRetryMax     = 60 * time.Second
	defaultRequestTimeout  = 20 * time.Second
	defaultCasTimeout      = 60 * time.Second
	defaultBatchLimit      = 200
	maxBatchLimit          = 250 // matches Arena MAX_PUSH_EVENTS
	defaultMaxBatchesTick  = 20
	defaultCasBatchSize    = 64
	maxCasBatchSize        = 1024
	maxJSONResponseBytes   = 4 * 1024 * 1024  // 4 MiB cap on JSON cluster payloads
	maxCASBatchBytes       = 32 * 1024 * 1024 // 32 MiB cap matching Arena MAX_CAS_BATCH_BYTES
	maxMerkleRepairTick    = 64               // bound per-tick bucket repairs so memory/latency stay flat
	idleRampThreshold      = 3
)

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type httpStatusError struct {
	status int
	path   string
	body   string
}

func (e *httpStatusError) Error() string {
	return fmt.Sprintf("HTTP %d from %s: %s", e.status, e.path, e.body)
}

func isHTTPStatus(err error, code int) bool {
	var he *httpStatusError
	return errors.As(err, &he) && he.status == code
}

// Config controls the fast Cloud <-> LAN background sync daemon.
type Config struct {
	PrimaryURL           string
	LocalURL             string
	ContestID            string
	PrimaryToken         string
	LocalToken           string
	AllowInsecurePrimary bool
	ActiveInterval       time.Duration
	IdleInterval         time.Duration
	MerkleInterval       time.Duration
	MaxBackoff           time.Duration
	CasRetryBase         time.Duration
	RequestTimeout       time.Duration
	CasTimeout           time.Duration
	BatchLimit           int
	MaxBatchesPerTick    int
	CasBatchSize         int
	HTTPClient           *http.Client
	Logger               *log.Logger
}

// Stats captures live synchronization metrics for /healthz and observability.
type Stats struct {
	OK                bool   `json:"ok"`
	Healthy           bool   `json:"healthy"`
	ContestID         string `json:"contestId"`
	PrimaryURL        string `json:"primaryUrl"`
	LocalURL          string `json:"localUrl"`
	SnapshotHash      string `json:"snapshotHash,omitempty"`
	EventsPulled      uint64 `json:"eventsPulled"`
	EventsPushed      uint64 `json:"eventsPushed"`
	CasBlobsSynced    uint64 `json:"casBlobsSynced"`
	CasSyncErrors     uint64 `json:"casSyncErrors"`
	MerkleChecks      uint64 `json:"merkleChecks"`
	MerkleRepairs     uint64 `json:"merkleRepairs"`
	TicksCompleted    uint64 `json:"ticksCompleted"`
	ConsecutiveErrors int64  `json:"consecutiveErrors"`
	ReconnectCount    uint64 `json:"reconnectCount"`
	LastSyncAt        string `json:"lastSyncAt,omitempty"`
	LastSyncLatencyMs int64  `json:"lastSyncLatencyMs"`
	CurrentIntervalMs int64  `json:"currentIntervalMs"`
	LastError         string `json:"lastError,omitempty"`
	LastCasError      string `json:"lastCasError,omitempty"`
}

// TickResult summarizes one synchronization cycle.
type TickResult struct {
	EventsPulled   int
	EventsPushed   int
	CasBlobsSynced int
	CasError       error
	MerkleChecked  bool
	MerkleRepairs  int
	MerkleHasMore  bool
	SnapshotHash   string
}

type nodeEndpoint struct {
	baseURL string
	token   string
}

// Syncer performs fast, bounded-memory bidirectional event + CAS + Merkle sync
// between a Cloud Primary Arena and a Campus LAN Arena over persistent HTTP/2 keep-alive connections.
type Syncer struct {
	primary           nodeEndpoint
	local             nodeEndpoint
	contestID         string
	activeInterval    time.Duration
	idleInterval      time.Duration
	merkleInterval    time.Duration
	maxBackoff        time.Duration
	casRetryBase      time.Duration
	requestTimeout    time.Duration
	casTimeout        time.Duration
	batchLimit        int
	maxBatchesPerTick int
	casBatchSize      int
	httpClient        *http.Client
	logger            *log.Logger

	mu                   sync.Mutex
	lastSyncedSnapshot   string
	nextCasRetryAt       time.Time
	casBackoff           time.Duration
	lastMerkleCheckAt    time.Time
	needsMerkleAfterHeal bool
	warnedZeroInsert     bool
	quietTicks           int
	hadOutage            bool
	lastSyncAt           time.Time
	lastError            string
	lastCasError         string

	eventsPulled      atomic.Uint64
	eventsPushed      atomic.Uint64
	casBlobsSynced    atomic.Uint64
	casSyncErrors     atomic.Uint64
	merkleChecks      atomic.Uint64
	merkleRepairs     atomic.Uint64
	ticksCompleted    atomic.Uint64
	consecutiveErrors atomic.Int64
	reconnectCount    atomic.Uint64
	lastSyncLatencyMs atomic.Int64
	currentIntervalMs atomic.Int64
}

func isLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func validateBaseURL(raw, label string, requireHTTPSRemote bool) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", fmt.Errorf("%s URL is required", label)
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("invalid %s URL: must be http or https with host", label)
	}
	if parsed.User != nil {
		return "", fmt.Errorf("invalid %s URL: embedded credentials are not allowed", label)
	}
	if requireHTTPSRemote && parsed.Scheme == "http" && !isLoopbackHost(parsed.Hostname()) {
		return "", fmt.Errorf("invalid %s URL: non-loopback primary must use https:// (pass --allow-insecure-primary for local/lab HTTP testing)", label)
	}
	return trimmed, nil
}

// New constructs a validated Syncer ready to run background Cloud <-> LAN sync.
func New(cfg Config) (*Syncer, error) {
	primaryURL, err := validateBaseURL(cfg.PrimaryURL, "primary", !cfg.AllowInsecurePrimary)
	if err != nil {
		return nil, err
	}
	localURL, err := validateBaseURL(cfg.LocalURL, "local", false)
	if err != nil {
		return nil, err
	}
	contestID := strings.TrimSpace(cfg.ContestID)
	if !uuidRe.MatchString(contestID) {
		return nil, errors.New("valid contestId UUID is required")
	}
	primaryToken := strings.TrimSpace(cfg.PrimaryToken)
	if primaryToken == "" {
		return nil, errors.New("primary node bearer token is required")
	}
	localToken := strings.TrimSpace(cfg.LocalToken)
	if localToken == "" {
		localToken = primaryToken
	}

	activeInterval := cfg.ActiveInterval
	if activeInterval <= 0 {
		activeInterval = defaultActiveInterval
	}
	idleInterval := cfg.IdleInterval
	if idleInterval <= 0 {
		idleInterval = defaultIdleInterval
	}
	if idleInterval < activeInterval {
		idleInterval = activeInterval
	}
	merkleInterval := cfg.MerkleInterval
	if merkleInterval <= 0 {
		merkleInterval = defaultMerkleInterval
	}
	maxBackoff := cfg.MaxBackoff
	if maxBackoff <= 0 {
		maxBackoff = defaultMaxBackoff
	}
	casRetryBase := cfg.CasRetryBase
	if casRetryBase <= 0 {
		casRetryBase = defaultCasRetryBase
	}
	reqTimeout := cfg.RequestTimeout
	if reqTimeout <= 0 {
		reqTimeout = defaultRequestTimeout
	}
	casTimeout := cfg.CasTimeout
	if casTimeout <= 0 {
		casTimeout = defaultCasTimeout
	}
	batchLimit := cfg.BatchLimit
	if batchLimit <= 0 {
		batchLimit = defaultBatchLimit
	}
	if batchLimit > maxBatchLimit {
		batchLimit = maxBatchLimit
	}
	maxBatches := cfg.MaxBatchesPerTick
	if maxBatches <= 0 {
		maxBatches = defaultMaxBatchesTick
	}
	casBatchSize := cfg.CasBatchSize
	if casBatchSize <= 0 {
		casBatchSize = defaultCasBatchSize
	}
	if casBatchSize > maxCasBatchSize {
		casBatchSize = maxCasBatchSize
	}

	httpCli := cfg.HTTPClient
	if httpCli == nil {
		tr := &http.Transport{
			ForceAttemptHTTP2:   true,
			MaxIdleConns:        16,
			MaxIdleConnsPerHost: 8,
			IdleConnTimeout:     90 * time.Second,
			TLSHandshakeTimeout: 10 * time.Second,
		}
		httpCli = &http.Client{
			Transport: tr,
			// Per-request timeouts are enforced via context.WithTimeout so CAS transfers can use casTimeout.
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}

	logger := cfg.Logger
	if logger == nil {
		logger = log.Default()
	}

	s := &Syncer{
		primary:           nodeEndpoint{baseURL: primaryURL, token: primaryToken},
		local:             nodeEndpoint{baseURL: localURL, token: localToken},
		contestID:         contestID,
		activeInterval:    activeInterval,
		idleInterval:      idleInterval,
		merkleInterval:    merkleInterval,
		maxBackoff:        maxBackoff,
		casRetryBase:      casRetryBase,
		requestTimeout:    reqTimeout,
		casTimeout:        casTimeout,
		batchLimit:        batchLimit,
		maxBatchesPerTick: maxBatches,
		casBatchSize:      casBatchSize,
		httpClient:        httpCli,
		logger:            logger,
	}
	s.currentIntervalMs.Store(activeInterval.Milliseconds())
	return s, nil
}

// Run executes the adaptive sync loop until ctx is canceled.
func (s *Syncer) Run(ctx context.Context) error {
	s.logger.Printf("[cluster-sync] starting sync contest=%s primary=%s local=%s active=%s idle=%s merkle=%s",
		s.contestID, s.primary.baseURL, s.local.baseURL, s.activeInterval, s.idleInterval, s.merkleInterval)

	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return nil
		}

		res, err := s.SyncOnce(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			consec := s.consecutiveErrors.Add(1)
			s.mu.Lock()
			s.needsMerkleAfterHeal = true
			s.hadOutage = true
			s.quietTicks = 0
			s.lastError = err.Error()
			s.mu.Unlock()

			wait := applyJitter(backoff, 0.30)
			if wait > s.maxBackoff {
				wait = s.maxBackoff
			}
			s.currentIntervalMs.Store(wait.Milliseconds())
			if consec == 1 || consec%5 == 0 {
				s.logger.Printf("[cluster-sync] sync error (consecutive=%d, retry in %s): %v", consec, wait.Round(time.Millisecond), err)
			}
			if backoff < s.maxBackoff {
				backoff *= 2
				if backoff > s.maxBackoff {
					backoff = s.maxBackoff
				}
			}
			if !sleepCtx(ctx, wait) {
				return nil
			}
			continue
		}

		backoff = time.Second
		prevErrs := s.consecutiveErrors.Swap(0)
		s.mu.Lock()
		if prevErrs > 0 && s.hadOutage {
			s.reconnectCount.Add(1)
			s.hadOutage = false
		}
		s.lastError = ""
		activity := res.EventsPulled + res.EventsPushed + res.CasBlobsSynced + res.MerkleRepairs
		var nextWait time.Duration
		if activity > 0 || (res.MerkleHasMore && res.MerkleRepairs > 0) {
			s.quietTicks = 0
			nextWait = s.activeInterval
		} else {
			s.quietTicks++
			if s.quietTicks >= idleRampThreshold {
				nextWait = s.idleInterval
			} else {
				nextWait = s.activeInterval
			}
		}
		s.mu.Unlock()

		s.currentIntervalMs.Store(nextWait.Milliseconds())
		if activity > 0 {
			s.logger.Printf("[cluster-sync] synced pulled=%d pushed=%d cas=%d merkleRepairs=%d",
				res.EventsPulled, res.EventsPushed, res.CasBlobsSynced, res.MerkleRepairs)
		}
		if !sleepCtx(ctx, nextWait) {
			return nil
		}
	}
}

// SyncOnce executes one complete fast bidirectional sync cycle:
// 1. Parallel watermark check (Primary + Local)
// 2. Parallel incremental watermark delta sync (Pull + Push) — runs BEFORE CAS so live events never stall
// 3. Snapshot + 4-level CAS delta sync when contestSnapshotHash changed (with exponential retry backoff)
// 4. Periodic or post-outage Bucketed Event Merkle anti-entropy
func (s *Syncer) SyncOnce(ctx context.Context) (TickResult, error) {
	started := time.Now()
	var out TickResult

	// 1. Fetch watermarks from Primary and Local concurrently (1 RTT).
	var (
		primaryWM watermarksResponse
		localWM   watermarksResponse
		errP      error
		errL      error
		wg        sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		primaryWM, errP = s.fetchWatermarks(ctx, s.primary)
	}()
	go func() {
		defer wg.Done()
		localWM, errL = s.fetchWatermarks(ctx, s.local)
	}()
	wg.Wait()
	if errP != nil {
		return out, fmt.Errorf("primary watermarks: %w", errP)
	}
	if errL != nil {
		return out, fmt.Errorf("local watermarks: %w", errL)
	}

	out.SnapshotHash = primaryWM.ContestSnapshotHash

	// 2. Bidirectional watermark delta sync FIRST so live submissions/verdicts are never blocked by CAS transfers.
	needPull := hasNewerWatermarks(primaryWM.Watermarks, localWM.Watermarks)
	needPush := hasNewerWatermarks(localWM.Watermarks, primaryWM.Watermarks)

	if needPull || needPush {
		var (
			pulledSent, pulledInserted int
			pushedSent, pushedInserted int
			errPull                    error
			errPush                    error
			deltaWG                    sync.WaitGroup
		)
		if needPull {
			deltaWG.Add(1)
			go func() {
				defer deltaWG.Done()
				pulledSent, pulledInserted, errPull = s.syncDirection(ctx, s.primary, s.local, copyWatermarks(localWM.Watermarks))
			}()
		}
		if needPush {
			deltaWG.Add(1)
			go func() {
				defer deltaWG.Done()
				pushedSent, pushedInserted, errPush = s.syncDirection(ctx, s.local, s.primary, copyWatermarks(primaryWM.Watermarks))
			}()
		}
		deltaWG.Wait()
		if errPull != nil {
			return out, fmt.Errorf("pull primary->local: %w", errPull)
		}
		if errPush != nil {
			return out, fmt.Errorf("push local->primary: %w", errPush)
		}
		// Track only actually inserted events as live activity so mismatched PXL_NODE_ID vs minted nodeId
		// cannot trigger an infinite 500ms duplicate sync storm.
		out.EventsPulled = pulledInserted
		out.EventsPushed = pushedInserted
		if pulledInserted > 0 {
			s.eventsPulled.Add(uint64(pulledInserted))
		}
		if pushedInserted > 0 {
			s.eventsPushed.Add(uint64(pushedInserted))
		}
		if (pulledSent > 0 && pulledInserted == 0) || (pushedSent > 0 && pushedInserted == 0) {
			s.mu.Lock()
			alreadyWarned := s.warnedZeroInsert
			s.warnedZeroInsert = true
			s.mu.Unlock()
			if !alreadyWarned {
				s.logger.Printf("[cluster-sync] warning: transferred events resulted in 0 new inserts (pulledSent=%d pushedSent=%d); verify LAN PXL_NODE_ID matches the minted peer nodeId in Cloud Admin Studio",
					pulledSent, pushedSent)
			}
		} else if pulledInserted > 0 || pushedInserted > 0 {
			s.mu.Lock()
			s.warnedZeroInsert = false
			s.mu.Unlock()
		}
	}

	// 3. Sync contest CAS blobs whenever the active snapshot hash changes (with exponential backoff on error).
	now := time.Now()
	s.mu.Lock()
	needCasSync := primaryWM.ContestSnapshotHash != "" &&
		primaryWM.ContestSnapshotHash != s.lastSyncedSnapshot &&
		(s.nextCasRetryAt.IsZero() || !now.Before(s.nextCasRetryAt))
	s.mu.Unlock()
	if needCasSync {
		blobs, casErr := s.syncSnapshotCas(ctx)
		out.CasBlobsSynced = blobs
		if blobs > 0 {
			s.casBlobsSynced.Add(uint64(blobs))
		}
		if casErr != nil {
			out.CasError = casErr
			s.casSyncErrors.Add(1)
			s.mu.Lock()
			if s.casBackoff <= 0 {
				s.casBackoff = s.casRetryBase
			} else {
				s.casBackoff *= 2
				if s.casBackoff > defaultCasRetryMax {
					s.casBackoff = defaultCasRetryMax
				}
			}
			retryIn := s.casBackoff
			s.nextCasRetryAt = now.Add(retryIn)
			s.lastCasError = casErr.Error()
			s.mu.Unlock()
			s.logger.Printf("[cluster-sync] CAS sync incomplete (next retry in %s): %v", retryIn, casErr)
		} else {
			s.mu.Lock()
			s.lastSyncedSnapshot = primaryWM.ContestSnapshotHash
			s.casBackoff = 0
			s.nextCasRetryAt = time.Time{}
			s.lastCasError = ""
			s.mu.Unlock()
		}
	}

	// 4. Targeted Bucketed Event Merkle anti-entropy on cadence or immediately after outage recovery.
	now = time.Now()
	s.mu.Lock()
	runMerkle := s.needsMerkleAfterHeal || s.lastMerkleCheckAt.IsZero() || now.Sub(s.lastMerkleCheckAt) >= s.merkleInterval
	s.mu.Unlock()

	if runMerkle {
		repairs, hasMore, err := s.runMerkleAntiEntropy(ctx)
		if err != nil {
			return out, fmt.Errorf("merkle anti-entropy: %w", err)
		}
		out.MerkleChecked = true
		out.MerkleRepairs = repairs
		out.MerkleHasMore = hasMore
		s.merkleChecks.Add(1)
		if repairs > 0 {
			s.merkleRepairs.Add(uint64(repairs))
		}
		s.mu.Lock()
		if hasMore && repairs > 0 {
			// Continue repairing remaining diverged buckets on the next active tick.
			s.needsMerkleAfterHeal = true
		} else {
			if hasMore && repairs == 0 {
				s.logger.Printf("[cluster-sync] warning: >%d Merkle buckets differ but 0 new events inserted; backing off to merkleInterval (%s)",
					maxMerkleRepairTick, s.merkleInterval)
			}
			s.lastMerkleCheckAt = now
			s.needsMerkleAfterHeal = false
		}
		s.mu.Unlock()
	}

	s.ticksCompleted.Add(1)
	s.lastSyncLatencyMs.Store(time.Since(started).Milliseconds())
	s.mu.Lock()
	s.lastSyncAt = time.Now().UTC()
	s.mu.Unlock()
	return out, nil
}

// Stats returns a thread-safe snapshot of live syncer metrics.
func (s *Syncer) Stats() Stats {
	s.mu.Lock()
	snapHash := s.lastSyncedSnapshot
	lastAt := s.lastSyncAt
	lastErr := s.lastError
	lastCasErr := s.lastCasError
	s.mu.Unlock()

	consec := s.consecutiveErrors.Load()
	st := Stats{
		OK:                true,
		Healthy:           consec == 0,
		ContestID:         s.contestID,
		PrimaryURL:        s.primary.baseURL,
		LocalURL:          s.local.baseURL,
		SnapshotHash:      snapHash,
		EventsPulled:      s.eventsPulled.Load(),
		EventsPushed:      s.eventsPushed.Load(),
		CasBlobsSynced:    s.casBlobsSynced.Load(),
		CasSyncErrors:     s.casSyncErrors.Load(),
		MerkleChecks:      s.merkleChecks.Load(),
		MerkleRepairs:     s.merkleRepairs.Load(),
		TicksCompleted:    s.ticksCompleted.Load(),
		ConsecutiveErrors: consec,
		ReconnectCount:    s.reconnectCount.Load(),
		LastSyncLatencyMs: s.lastSyncLatencyMs.Load(),
		CurrentIntervalMs: s.currentIntervalMs.Load(),
		LastError:         lastErr,
		LastCasError:      lastCasErr,
	}
	if !lastAt.IsZero() {
		st.LastSyncAt = lastAt.Format(time.RFC3339)
	}
	return st
}

// HealthHandler returns an HTTP handler exposing live JSON telemetry on /healthz.
func (s *Syncer) HealthHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		st := s.Stats()
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if !st.Healthy {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
		_ = json.NewEncoder(w).Encode(st)
	})
	return mux
}

// ---------------------------------------------------------------------------
// Wire Types & HTTP Helpers
// ---------------------------------------------------------------------------

type watermarksResponse struct {
	OK                  bool             `json:"ok"`
	LocalNodeID         string           `json:"localNodeId"`
	ContestSnapshotHash string           `json:"contestSnapshotHash"`
	Watermarks          map[string]int64 `json:"watermarks"`
	Error               string           `json:"error,omitempty"`
}

type clusterEvent struct {
	EventID      string         `json:"eventId"`
	OriginNodeID string         `json:"originNodeId"`
	OriginSeq    int64          `json:"originSeq"`
	ContestID    string         `json:"contestId,omitempty"`
	EventType    string         `json:"eventType"`
	HlcTs        string         `json:"hlcTs"`
	Payload      map[string]any `json:"payload"`
	Signature    *string        `json:"signature,omitempty"`
}

type pullEventsResponse struct {
	OK     bool           `json:"ok"`
	Count  int            `json:"count"`
	Events []clusterEvent `json:"events"`
	Error  string         `json:"error,omitempty"`
}

type pushEventsResponse struct {
	OK           bool   `json:"ok"`
	Received     int    `json:"received"`
	Inserted     int    `json:"inserted"`
	Materialized int    `json:"materialized"`
	Error        string `json:"error,omitempty"`
}

type merkleBucket struct {
	OriginNodeID string `json:"originNodeId"`
	BucketIndex  int    `json:"bucketIndex"`
	MinSeq       int64  `json:"minSeq"`
	MaxSeq       int64  `json:"maxSeq"`
	Count        int    `json:"count"`
	Hash         string `json:"hash"`
}

type merkleSummary struct {
	BucketSize  int            `json:"bucketSize"`
	RootHash    string         `json:"rootHash"`
	TotalEvents int            `json:"totalEvents"`
	Buckets     []merkleBucket `json:"buckets"`
}

type merkleResponse struct {
	OK          bool          `json:"ok"`
	LocalNodeID string        `json:"localNodeId"`
	Truncated   bool          `json:"truncated"`
	Merkle      merkleSummary `json:"merkle"`
	Error       string        `json:"error,omitempty"`
}

type snapshotResponse struct {
	OK       bool `json:"ok"`
	Snapshot struct {
		ActiveRevisions []struct {
			ManifestSha256 string         `json:"manifestSha256"`
			ManifestJSON   map[string]any `json:"manifestJson"`
		} `json:"activeRevisions"`
	} `json:"snapshot"`
	Error string `json:"error,omitempty"`
}

type casMissingResponse struct {
	OK      bool     `json:"ok"`
	Missing []string `json:"missing"`
	Error   string   `json:"error,omitempty"`
}

type casPutBatchResponse struct {
	OK      bool   `json:"ok"`
	Stored  int    `json:"stored"`
	Existed int    `json:"existed"`
	Count   int    `json:"count"`
	Error   string `json:"error,omitempty"`
}

// readBounded reads up to maxBytes (+1 sentinel) while pre-sizing the buffer from Content-Length
// when available to avoid Go io.ReadAll's 2x slice-doubling memory spikes on large CAS batches.
func readBounded(r io.Reader, contentLen int64, maxBytes int64) ([]byte, bool, error) {
	if contentLen > maxBytes {
		return nil, true, nil
	}
	var buf bytes.Buffer
	if contentLen > 0 {
		buf.Grow(int(contentLen))
	}
	n, err := io.Copy(&buf, io.LimitReader(r, maxBytes+1))
	if err != nil {
		return nil, false, err
	}
	if n > maxBytes {
		return nil, true, nil
	}
	return buf.Bytes(), false, nil
}

func (s *Syncer) doJSON(ctx context.Context, ep nodeEndpoint, method, path string, reqBody any, out any) error {
	reqCtx, cancel := context.WithTimeout(ctx, s.requestTimeout)
	defer cancel()

	var bodyReader io.Reader
	if reqBody != nil {
		raw, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(reqCtx, method, ep.baseURL+path, bodyReader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+ep.token)
	req.Header.Set("Accept", "application/json")
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	raw, truncated, err := readBounded(resp.Body, resp.ContentLength, maxJSONResponseBytes)
	if err != nil {
		return err
	}
	if truncated {
		return fmt.Errorf("response %s exceeded %d bytes", path, maxJSONResponseBytes)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &httpStatusError{status: resp.StatusCode, path: path, body: truncateErrBody(raw)}
	}
	if out != nil {
		if err := json.Unmarshal(raw, out); err != nil {
			return fmt.Errorf("decode %s: %w", path, err)
		}
	}
	return nil
}

func (s *Syncer) fetchWatermarks(ctx context.Context, ep nodeEndpoint) (watermarksResponse, error) {
	var resp watermarksResponse
	q := url.Values{}
	q.Set("contestId", s.contestID)
	if err := s.doJSON(ctx, ep, http.MethodGet, "/api/cluster/watermarks?"+q.Encode(), nil, &resp); err != nil {
		return resp, err
	}
	if !resp.OK {
		return resp, fmt.Errorf("watermarks failed: %s", resp.Error)
	}
	if resp.Watermarks == nil {
		resp.Watermarks = map[string]int64{}
	}
	return resp, nil
}

func (s *Syncer) pullEvents(ctx context.Context, ep nodeEndpoint, sinceWM map[string]int64, originNodeID string, bucketIndex int, limit int) ([]clusterEvent, error) {
	if limit <= 0 {
		limit = s.batchLimit
	}
	q := url.Values{}
	q.Set("contestId", s.contestID)
	q.Set("limit", strconv.Itoa(limit))
	if originNodeID != "" && bucketIndex >= 0 {
		q.Set("originNodeId", originNodeID)
		q.Set("bucketIndex", strconv.Itoa(bucketIndex))
	} else if sinceWM != nil {
		wmJSON, err := json.Marshal(sinceWM)
		if err != nil {
			return nil, err
		}
		q.Set("watermarks", string(wmJSON))
	}

	var resp pullEventsResponse
	if err := s.doJSON(ctx, ep, http.MethodGet, "/api/cluster/events?"+q.Encode(), nil, &resp); err != nil {
		return nil, err
	}
	if !resp.OK {
		return nil, fmt.Errorf("pull events failed: %s", resp.Error)
	}
	return resp.Events, nil
}

func (s *Syncer) pushEvents(ctx context.Context, ep nodeEndpoint, events []clusterEvent) (pushEventsResponse, error) {
	var resp pushEventsResponse
	if len(events) == 0 {
		resp.OK = true
		return resp, nil
	}
	payload := map[string]any{
		"contestId": s.contestID,
		"events":    events,
	}
	if err := s.doJSON(ctx, ep, http.MethodPost, "/api/cluster/events", payload, &resp); err != nil {
		return resp, err
	}
	if !resp.OK {
		return resp, fmt.Errorf("push events failed: %s", resp.Error)
	}
	return resp, nil
}

func (s *Syncer) syncDirection(ctx context.Context, src, dst nodeEndpoint, dstWM map[string]int64) (int, int, error) {
	totalSent := 0
	totalInserted := 0
	for batch := 0; batch < s.maxBatchesPerTick; batch++ {
		events, err := s.pullEvents(ctx, src, dstWM, "", -1, s.batchLimit)
		if err != nil {
			return totalSent, totalInserted, err
		}
		if len(events) == 0 {
			break
		}
		pushRes, err := s.pushEvents(ctx, dst, events)
		if err != nil {
			return totalSent, totalInserted, err
		}
		totalSent += len(events)
		totalInserted += pushRes.Inserted
		progressed := false
		for _, ev := range events {
			if ev.OriginNodeID != "" && ev.OriginSeq > dstWM[ev.OriginNodeID] {
				dstWM[ev.OriginNodeID] = ev.OriginSeq
				progressed = true
			}
		}
		if len(events) < s.batchLimit || !progressed {
			break
		}
	}
	return totalSent, totalInserted, nil
}

// ---------------------------------------------------------------------------
// 4-Level Merkle DAG CAS Delta Sync (Zero-Recompression Gzip Pass-Through)
// ---------------------------------------------------------------------------

func (s *Syncer) syncSnapshotCas(ctx context.Context) (int, error) {
	var snap snapshotResponse
	q := url.Values{}
	q.Set("contestId", s.contestID)
	if err := s.doJSON(ctx, s.primary, http.MethodGet, "/api/cluster/snapshot?"+q.Encode(), nil, &snap); err != nil {
		return 0, err
	}
	if !snap.OK {
		return 0, fmt.Errorf("snapshot export failed: %s", snap.Error)
	}

	// Round 1: collect Level-1 manifests, PDFs, custom checker files, and Level-2 group tree hashes.
	level1And2 := make([]string, 0, 64)
	groupHashes := make([]string, 0, 32)
	seen := make(map[string]struct{}, 128)
	addHash := func(target *[]string, h string) {
		h = strings.ToLower(strings.TrimSpace(h))
		if !cas.ValidHash(h) {
			return
		}
		if _, dup := seen[h]; dup {
			return
		}
		seen[h] = struct{}{}
		*target = append(*target, h)
	}

	for _, rev := range snap.Snapshot.ActiveRevisions {
		addHash(&level1And2, rev.ManifestSha256)
		if rev.ManifestJSON == nil {
			continue
		}
		if pdfHash, ok := rev.ManifestJSON["statementPdfHash"].(string); ok {
			addHash(&level1And2, pdfHash)
		}
		if checker, ok := rev.ManifestJSON["checker"].(map[string]any); ok {
			if files, ok := checker["files"].([]any); ok {
				for _, item := range files {
					if m, ok := item.(map[string]any); ok {
						if fh, ok := m["sha256"].(string); ok {
							addHash(&level1And2, fh)
						}
					}
				}
			}
		}
		if groups, ok := rev.ManifestJSON["groups"].([]any); ok {
			for _, item := range groups {
				if m, ok := item.(map[string]any); ok {
					if gh, ok := m["treeHash"].(string); ok {
						h := strings.ToLower(strings.TrimSpace(gh))
						if cas.ValidHash(h) {
							groupHashes = append(groupHashes, h)
							addHash(&level1And2, h)
						}
					}
				}
			}
		}
	}

	totalSynced := 0
	if len(level1And2) > 0 {
		n, err := s.transferMissingCasHashes(ctx, level1And2)
		if err != nil {
			return totalSynced, err
		}
		totalSynced += n
	}

	// Round 2: fetch Level-2 group JSON blobs from Primary to discover Level-3 (.in / .ans) leaf hashes,
	// then transfer strictly the leaf blobs missing on Local via zero-recompression gzip pass-through.
	if len(groupHashes) > 0 {
		uniqueGroups := dedupeHashes(groupHashes)
		leafHashes, err := s.extractLeafHashesFromGroups(ctx, uniqueGroups)
		if err != nil {
			return totalSynced, err
		}
		if len(leafHashes) > 0 {
			n, err := s.transferMissingCasHashes(ctx, leafHashes)
			if err != nil {
				return totalSynced, err
			}
			totalSynced += n
		}
	}

	return totalSynced, nil
}

func (s *Syncer) extractLeafHashesFromGroups(ctx context.Context, groupHashes []string) ([]string, error) {
	leaves := make([]string, 0, len(groupHashes)*32)
	seen := make(map[string]struct{}, len(groupHashes)*32)

	var fetchChunk func(chunk []string) error
	fetchChunk = func(chunk []string) error {
		payload, comp, missingCount, err := s.fetchCasBatch(ctx, s.primary, chunk)
		if err != nil {
			if isHTTPStatus(err, http.StatusRequestEntityTooLarge) && len(chunk) > 1 {
				mid := len(chunk) / 2
				if err := fetchChunk(chunk[:mid]); err != nil {
					return err
				}
				return fetchChunk(chunk[mid:])
			}
			return err
		}
		if missingCount > 0 {
			return fmt.Errorf("primary reported %d missing group CAS object(s)", missingCount)
		}
		blobs, err := decodeCasBatchFrames(payload, comp)
		if err != nil {
			return err
		}
		for _, expected := range chunk {
			blob, ok := blobs[expected]
			if !ok {
				return fmt.Errorf("primary omitted requested group blob %s", expected)
			}
			var grp struct {
				Cases []struct {
					InHash  string `json:"inHash"`
					AnsHash string `json:"ansHash"`
				} `json:"cases"`
			}
			if err := json.Unmarshal(blob, &grp); err != nil {
				return fmt.Errorf("decode group blob %s: %w", expected, err)
			}
			for _, tc := range grp.Cases {
				for _, raw := range []string{tc.InHash, tc.AnsHash} {
					h := strings.ToLower(strings.TrimSpace(raw))
					if !cas.ValidHash(h) {
						continue
					}
					if _, dup := seen[h]; dup {
						continue
					}
					seen[h] = struct{}{}
					leaves = append(leaves, h)
				}
			}
		}
		return nil
	}

	for start := 0; start < len(groupHashes); start += s.casBatchSize {
		end := start + s.casBatchSize
		if end > len(groupHashes) {
			end = len(groupHashes)
		}
		if err := fetchChunk(groupHashes[start:end]); err != nil {
			return nil, err
		}
	}
	return leaves, nil
}

func (s *Syncer) transferMissingCasHashes(ctx context.Context, hashes []string) (int, error) {
	hashes = dedupeHashes(hashes)
	if len(hashes) == 0 {
		return 0, nil
	}

	// Ask Local which hashes it is missing (in bounded chunks).
	// If Local returns HTTP 403 (e.g. contest-scoped peer token before Local's DB has indexed
	// the new revision hashes), fall back to pushing directly via idempotent /api/cas/put-batch.
	var missing []string
	for start := 0; start < len(hashes); start += s.casBatchSize {
		end := start + s.casBatchSize
		if end > len(hashes) {
			end = len(hashes)
		}
		chunk := hashes[start:end]
		var resp casMissingResponse
		req := map[string]any{
			"contestId": s.contestID,
			"hashes":    chunk,
		}
		err := s.doJSON(ctx, s.local, http.MethodPost, "/api/cas/missing", req, &resp)
		if err != nil {
			if isHTTPStatus(err, http.StatusForbidden) {
				missing = append(missing, chunk...)
				continue
			}
			return 0, err
		}
		if !resp.OK {
			return 0, fmt.Errorf("local cas missing failed: %s", resp.Error)
		}
		missing = append(missing, resp.Missing...)
	}
	if len(missing) == 0 {
		return 0, nil
	}

	// Fetch missing chunks from Primary (gzip) and forward directly to Local put-batch.
	// Recursively bisects any chunk that exceeds Arena's 32 MiB MAX_CAS_BATCH_BYTES (HTTP 413).
	transferred := 0
	var transferChunk func(chunk []string) error
	transferChunk = func(chunk []string) error {
		payload, comp, missingCount, err := s.fetchCasBatch(ctx, s.primary, chunk)
		if err != nil {
			if isHTTPStatus(err, http.StatusRequestEntityTooLarge) && len(chunk) > 1 {
				mid := len(chunk) / 2
				if err := transferChunk(chunk[:mid]); err != nil {
					return err
				}
				return transferChunk(chunk[mid:])
			}
			return err
		}
		if missingCount > 0 {
			return fmt.Errorf("primary reported %d missing CAS blob(s) in batch", missingCount)
		}
		if len(payload) == 0 {
			return fmt.Errorf("primary returned empty CAS batch for %d requested hash(es)", len(chunk))
		}
		stored, err := s.putCasBatch(ctx, s.local, payload, comp)
		if err != nil {
			if isHTTPStatus(err, http.StatusRequestEntityTooLarge) && len(chunk) > 1 {
				mid := len(chunk) / 2
				if err := transferChunk(chunk[:mid]); err != nil {
					return err
				}
				return transferChunk(chunk[mid:])
			}
			return err
		}
		transferred += stored
		return nil
	}

	for start := 0; start < len(missing); start += s.casBatchSize {
		end := start + s.casBatchSize
		if end > len(missing) {
			end = len(missing)
		}
		if err := transferChunk(missing[start:end]); err != nil {
			return transferred, err
		}
	}
	return transferred, nil
}

func normalizeCasCompression(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "identity", "none":
		return "none", nil
	case "gzip":
		return "gzip", nil
	case "zstd":
		return "zstd", nil
	default:
		return "", fmt.Errorf("unsupported CAS compression %q", raw)
	}
}

func (s *Syncer) fetchCasBatch(ctx context.Context, ep nodeEndpoint, hashes []string) ([]byte, string, int, error) {
	casCtx, cancel := context.WithTimeout(ctx, s.casTimeout)
	defer cancel()

	body, err := json.Marshal(map[string]any{
		"contestId":   s.contestID,
		"hashes":      hashes,
		"compression": "gzip",
	})
	if err != nil {
		return nil, "", 0, err
	}
	req, err := http.NewRequestWithContext(casCtx, http.MethodPost, ep.baseURL+"/api/cas/fetch-batch", bytes.NewReader(body))
	if err != nil {
		return nil, "", 0, err
	}
	req.Header.Set("Authorization", "Bearer "+ep.token)
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, "", 0, err
	}
	defer resp.Body.Close()

	raw, truncated, err := readBounded(resp.Body, resp.ContentLength, maxCASBatchBytes)
	if err != nil {
		return nil, "", 0, err
	}
	if truncated {
		return nil, "", 0, &httpStatusError{
			status: http.StatusRequestEntityTooLarge,
			path:   "/api/cas/fetch-batch",
			body:   fmt.Sprintf("response exceeded %d bytes", maxCASBatchBytes),
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", 0, &httpStatusError{
			status: resp.StatusCode,
			path:   "/api/cas/fetch-batch",
			body:   truncateErrBody(raw),
		}
	}
	rawComp := resp.Header.Get("X-Pxl-Cas-Compression")
	if strings.TrimSpace(rawComp) == "" {
		rawComp = "gzip"
	}
	comp, err := normalizeCasCompression(rawComp)
	if err != nil {
		return nil, "", 0, err
	}
	missingCount := 0
	if rawMissing := strings.TrimSpace(resp.Header.Get("X-Pxl-Cas-Missing")); rawMissing != "" {
		if parsed, err := strconv.Atoi(rawMissing); err == nil && parsed > 0 {
			missingCount = parsed
		}
	}
	return raw, comp, missingCount, nil
}

func (s *Syncer) putCasBatch(ctx context.Context, ep nodeEndpoint, payload []byte, comp string) (int, error) {
	casCtx, cancel := context.WithTimeout(ctx, s.casTimeout)
	defer cancel()

	normComp, err := normalizeCasCompression(comp)
	if err != nil {
		return 0, err
	}
	q := url.Values{}
	q.Set("contestId", s.contestID)
	req, err := http.NewRequestWithContext(casCtx, http.MethodPost, ep.baseURL+"/api/cas/put-batch?"+q.Encode(), bytes.NewReader(payload))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+ep.token)
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-Pxl-Cas-Compression", normComp)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	raw, truncated, err := readBounded(resp.Body, resp.ContentLength, maxJSONResponseBytes)
	if err != nil {
		return 0, err
	}
	if truncated {
		return 0, fmt.Errorf("response /api/cas/put-batch exceeded %d bytes", maxJSONResponseBytes)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, &httpStatusError{
			status: resp.StatusCode,
			path:   "/api/cas/put-batch",
			body:   truncateErrBody(raw),
		}
	}
	var out casPutBatchResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return 0, fmt.Errorf("decode put-batch: %w", err)
	}
	if !out.OK {
		return 0, fmt.Errorf("put-batch failed: %s", out.Error)
	}
	return out.Stored, nil
}

func decodeCasBatchFrames(payload []byte, comp string) (map[string][]byte, error) {
	var raw []byte
	switch strings.ToLower(strings.TrimSpace(comp)) {
	case "gzip":
		zr, err := gzip.NewReader(bytes.NewReader(payload))
		if err != nil {
			return nil, fmt.Errorf("gzip reader: %w", err)
		}
		defer zr.Close()
		buf, truncated, err := readBounded(zr, -1, maxCASBatchBytes)
		if err != nil {
			return nil, fmt.Errorf("gzip read: %w", err)
		}
		if truncated {
			return nil, errors.New("uncompressed CAS batch exceeded safety cap")
		}
		raw = buf
	case "", "none", "identity":
		raw = payload
	default:
		return nil, fmt.Errorf("unsupported CAS compression %q", comp)
	}

	out := make(map[string][]byte)
	offset := 0
	for offset < len(raw) {
		if offset+36 > len(raw) {
			return out, errors.New("truncated CAS frame header")
		}
		h := hex.EncodeToString(raw[offset : offset+32])
		byteLen := int(binary.BigEndian.Uint32(raw[offset+32 : offset+36]))
		offset += 36
		if byteLen < 0 || offset+byteLen > len(raw) {
			return out, errors.New("truncated CAS frame payload")
		}
		// Zero-copy slice into `raw` avoids allocating a third buffer in memory-capped containers.
		blob := raw[offset : offset+byteLen : offset+byteLen]
		offset += byteLen
		if cas.SHA256Hex(blob) != h {
			return out, fmt.Errorf("CAS hash verification failed for %s", h)
		}
		out[h] = blob
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Bucketed Event Merkle Anti-Entropy
// ---------------------------------------------------------------------------

type merkleDiff struct {
	OriginNodeID string
	BucketIndex  int
	Side         string // "missing_local", "missing_remote", "divergent"
}

func (s *Syncer) runMerkleAntiEntropy(ctx context.Context) (int, bool, error) {
	var (
		primaryM merkleResponse
		localM   merkleResponse
		errP     error
		errL     error
		wg       sync.WaitGroup
	)
	q := url.Values{}
	q.Set("contestId", s.contestID)
	path := "/api/cluster/merkle?" + q.Encode()

	wg.Add(2)
	go func() {
		defer wg.Done()
		errP = s.doJSON(ctx, s.primary, http.MethodGet, path, nil, &primaryM)
	}()
	go func() {
		defer wg.Done()
		errL = s.doJSON(ctx, s.local, http.MethodGet, path, nil, &localM)
	}()
	wg.Wait()
	if errP != nil {
		return 0, false, fmt.Errorf("primary merkle: %w", errP)
	}
	if errL != nil {
		return 0, false, fmt.Errorf("local merkle: %w", errL)
	}
	if !primaryM.OK {
		return 0, false, fmt.Errorf("primary merkle error: %s", primaryM.Error)
	}
	if !localM.OK {
		return 0, false, fmt.Errorf("local merkle error: %s", localM.Error)
	}
	if primaryM.Truncated || localM.Truncated {
		s.logger.Printf("[cluster-sync] warning: Merkle scan truncated (primary=%v local=%v); relying on watermark delta for tail events",
			primaryM.Truncated, localM.Truncated)
	}

	diffs := diffMerkleBuckets(localM.Merkle, primaryM.Merkle)
	if len(diffs) == 0 {
		return 0, false, nil
	}
	hasMore := len(diffs) > maxMerkleRepairTick
	if hasMore {
		diffs = diffs[:maxMerkleRepairTick]
	}

	// Ensure pull limit covers full Merkle buckets (default 100) even if BatchLimit is configured lower.
	bucketLimit := s.batchLimit
	if primaryM.Merkle.BucketSize > bucketLimit {
		bucketLimit = primaryM.Merkle.BucketSize
	}
	if localM.Merkle.BucketSize > bucketLimit {
		bucketLimit = localM.Merkle.BucketSize
	}
	if bucketLimit > maxBatchLimit {
		bucketLimit = maxBatchLimit
	}

	repairedEvents := 0
	for _, d := range diffs {
		if d.Side == "missing_local" || d.Side == "divergent" {
			evs, err := s.pullEvents(ctx, s.primary, nil, d.OriginNodeID, d.BucketIndex, bucketLimit)
			if err != nil {
				return repairedEvents, true, err
			}
			if len(evs) > 0 {
				pushRes, err := s.pushEvents(ctx, s.local, evs)
				if err != nil {
					return repairedEvents, true, err
				}
				if pushRes.Inserted > 0 {
					repairedEvents += pushRes.Inserted
					s.eventsPulled.Add(uint64(pushRes.Inserted))
				}
			}
		}
		if d.Side == "missing_remote" || d.Side == "divergent" {
			evs, err := s.pullEvents(ctx, s.local, nil, d.OriginNodeID, d.BucketIndex, bucketLimit)
			if err != nil {
				return repairedEvents, true, err
			}
			if len(evs) > 0 {
				pushRes, err := s.pushEvents(ctx, s.primary, evs)
				if err != nil {
					return repairedEvents, true, err
				}
				if pushRes.Inserted > 0 {
					repairedEvents += pushRes.Inserted
					s.eventsPushed.Add(uint64(pushRes.Inserted))
				}
			}
		}
	}
	return repairedEvents, hasMore, nil
}

// diffMerkleBuckets mirrors Arena's diffEventMerkleBuckets deterministically.
func diffMerkleBuckets(local, remote merkleSummary) []merkleDiff {
	if local.RootHash == remote.RootHash && local.TotalEvents == remote.TotalEvents {
		return nil
	}
	type key struct {
		origin string
		idx    int
	}
	lMap := make(map[key]merkleBucket, len(local.Buckets))
	for _, b := range local.Buckets {
		lMap[key{b.OriginNodeID, b.BucketIndex}] = b
	}
	rMap := make(map[key]merkleBucket, len(remote.Buckets))
	for _, b := range remote.Buckets {
		rMap[key{b.OriginNodeID, b.BucketIndex}] = b
	}

	seen := make(map[key]struct{}, len(lMap)+len(rMap))
	keys := make([]key, 0, len(lMap)+len(rMap))
	for k := range lMap {
		seen[k] = struct{}{}
		keys = append(keys, k)
	}
	for k := range rMap {
		if _, ok := seen[k]; !ok {
			keys = append(keys, k)
		}
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].origin != keys[j].origin {
			return keys[i].origin < keys[j].origin
		}
		return keys[i].idx < keys[j].idx
	})

	var diffs []merkleDiff
	for _, k := range keys {
		lb, hasL := lMap[k]
		rb, hasR := rMap[k]
		switch {
		case !hasL && hasR:
			diffs = append(diffs, merkleDiff{OriginNodeID: k.origin, BucketIndex: k.idx, Side: "missing_local"})
		case hasL && !hasR:
			diffs = append(diffs, merkleDiff{OriginNodeID: k.origin, BucketIndex: k.idx, Side: "missing_remote"})
		case lb.Hash != rb.Hash || lb.Count != rb.Count:
			diffs = append(diffs, merkleDiff{OriginNodeID: k.origin, BucketIndex: k.idx, Side: "divergent"})
		}
	}
	return diffs
}

// ---------------------------------------------------------------------------
// Small Utilities
// ---------------------------------------------------------------------------

func hasNewerWatermarks(src, dst map[string]int64) bool {
	for origin, seq := range src {
		if seq > dst[origin] {
			return true
		}
	}
	return false
}

func copyWatermarks(in map[string]int64) map[string]int64 {
	out := make(map[string]int64, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func dedupeHashes(hashes []string) []string {
	seen := make(map[string]struct{}, len(hashes))
	out := make([]string, 0, len(hashes))
	for _, h := range hashes {
		h = strings.ToLower(strings.TrimSpace(h))
		if !cas.ValidHash(h) {
			continue
		}
		if _, dup := seen[h]; dup {
			continue
		}
		seen[h] = struct{}{}
		out = append(out, h)
	}
	return out
}

func applyJitter(base time.Duration, fraction float64) time.Duration {
	if base <= 0 || fraction <= 0 {
		return base
	}
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return base
	}
	// Uniform in [-1, +1]
	u := (float64(binary.BigEndian.Uint64(b[:]))/float64(^uint64(0)))*2.0 - 1.0
	scaled := float64(base) * (1.0 + u*fraction)
	if scaled < float64(100*time.Millisecond) {
		return 100 * time.Millisecond
	}
	return time.Duration(scaled)
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func truncateErrBody(raw []byte) string {
	s := strings.TrimSpace(string(raw))
	if len(s) > 200 {
		return s[:200] + "..."
	}
	return s
}

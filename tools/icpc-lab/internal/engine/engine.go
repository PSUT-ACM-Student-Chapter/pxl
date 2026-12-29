package engine

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/corpus"
	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/toxiproxy"
)

const (
	maxLatencyWindow   = 1024
	maxSeriesSamples   = 180 // 6 minutes at 2s cadence
	maxMismatchesKept  = 50
	maxEventLogKept    = 60
	maxTrackedSubs     = 20000
	maxSSELineBytes    = 256 * 1024
	minVerdictWatchers = 16
	maxVerdictWatchers = 120
)

// AutoRampConfig steps load upward automatically until an SLO threshold is breached.
type AutoRampConfig struct {
	Enabled         bool    `json:"enabled"`
	StepSubsPerMin  int     `json:"stepSubsPerMin"`
	StepIntervalSec int     `json:"stepIntervalSec"`
	MaxSubsPerMin   int     `json:"maxSubsPerMin"`
	MaxP99VerdictMs int64   `json:"maxP99VerdictMs"`
	MaxErrorRatePct float64 `json:"maxErrorRatePct"`
}

// LoadConfig defines live adjustable load parameters controlled from the Web UI or CLI.
type LoadConfig struct {
	SubsPerMin        int            `json:"subsPerMin"`
	SpectatorCount    int            `json:"spectatorCount"`
	IdeRunsPerMin     int            `json:"ideRunsPerMin"`
	DupRetryPct       int            `json:"dupRetryPct"`
	ReuseMemo         bool           `json:"reuseMemo"`
	TargetRatioLanPct int            `json:"targetRatioLanPct"`
	PollIntervalSec   int            `json:"pollIntervalSec"`
	HiddenTabPct      int            `json:"hiddenTabPct"`
	FetchPDF          bool           `json:"fetchPdf"`
	Mix               corpus.Mix     `json:"mix"`
	AutoRamp          AutoRampConfig `json:"autoRamp"`
}

func DefaultLoadConfig() LoadConfig {
	return LoadConfig{
		SubsPerMin:        60,
		SpectatorCount:    40,
		IdeRunsPerMin:     10,
		DupRetryPct:       5,
		ReuseMemo:         false,
		TargetRatioLanPct: 0,
		PollIntervalSec:   0,
		HiddenTabPct:      0,
		FetchPDF:          false,
		Mix:               corpus.DefaultMix(),
		AutoRamp: AutoRampConfig{
			Enabled:         false,
			StepSubsPerMin:  40,
			StepIntervalSec: 15,
			MaxSubsPerMin:   1200,
			MaxP99VerdictMs: 8000,
			MaxErrorRatePct: 2.0,
		},
	}
}

func (c *LoadConfig) Clamp() {
	if c.SubsPerMin < 0 {
		c.SubsPerMin = 0
	}
	if c.SubsPerMin > 2400 {
		c.SubsPerMin = 2400
	}
	if c.SpectatorCount < 0 {
		c.SpectatorCount = 0
	}
	if c.SpectatorCount > 2500 {
		c.SpectatorCount = 2500
	}
	if c.IdeRunsPerMin < 0 {
		c.IdeRunsPerMin = 0
	}
	if c.IdeRunsPerMin > 600 {
		c.IdeRunsPerMin = 600
	}
	if c.DupRetryPct < 0 {
		c.DupRetryPct = 0
	}
	if c.DupRetryPct > 50 {
		c.DupRetryPct = 50
	}
	if c.TargetRatioLanPct < 0 {
		c.TargetRatioLanPct = 0
	}
	if c.TargetRatioLanPct > 100 {
		c.TargetRatioLanPct = 100
	}
	if c.PollIntervalSec < 0 {
		c.PollIntervalSec = 0
	}
	if c.PollIntervalSec > 60 {
		c.PollIntervalSec = 60
	}
	if c.HiddenTabPct < 0 {
		c.HiddenTabPct = 0
	}
	if c.HiddenTabPct > 100 {
		c.HiddenTabPct = 100
	}
	if c.Mix.AC < 0 {
		c.Mix.AC = 0
	}
	if c.Mix.WA < 0 {
		c.Mix.WA = 0
	}
	if c.Mix.TLE < 0 {
		c.Mix.TLE = 0
	}
	if c.Mix.MLE < 0 {
		c.Mix.MLE = 0
	}
	if c.Mix.RTE < 0 {
		c.Mix.RTE = 0
	}
	if c.Mix.CE < 0 {
		c.Mix.CE = 0
	}
	if c.Mix.GrayZone < 0 {
		c.Mix.GrayZone = 0
	}
	if c.Mix.Killer < 0 {
		c.Mix.Killer = 0
	}
	if c.AutoRamp.StepSubsPerMin <= 0 {
		c.AutoRamp.StepSubsPerMin = 40
	}
	if c.AutoRamp.StepIntervalSec < 5 {
		c.AutoRamp.StepIntervalSec = 15
	}
	if c.AutoRamp.MaxSubsPerMin <= 0 || c.AutoRamp.MaxSubsPerMin > 2400 {
		c.AutoRamp.MaxSubsPerMin = 1200
	}
	if c.AutoRamp.MaxP99VerdictMs <= 0 {
		c.AutoRamp.MaxP99VerdictMs = 8000
	}
	if c.AutoRamp.MaxErrorRatePct <= 0 {
		c.AutoRamp.MaxErrorRatePct = 2.0
	}
}

type VerdictMismatch struct {
	SubmissionID string    `json:"submissionId"`
	SolutionID   string    `json:"solutionId"`
	Expected     string    `json:"expected"`
	Actual       string    `json:"actual"`
	At           time.Time `json:"at"`
}

type BreakingPoint struct {
	ReachedAt            time.Time `json:"reachedAt"`
	PeakStableSubsPerMin int       `json:"peakStableSubsPerMin"`
	BreachSubsPerMin     int       `json:"breachSubsPerMin"`
	P99VerdictMs         int64     `json:"p99VerdictMs"`
	ErrorRatePct         float64   `json:"errorRatePct"`
	Reason               string    `json:"reason"`
}

type EventLogEntry struct {
	At      time.Time `json:"at"`
	Level   string    `json:"level"` // info, warn, error, success
	Message string    `json:"message"`
}

type MetricSample struct {
	At               time.Time `json:"at"`
	SubsPerMinActual float64   `json:"subsPerMinActual"`
	SubmitP95Ms      int64     `json:"submitP95Ms"`
	VerdictP95Ms     int64     `json:"verdictP95Ms"`
	VerdictP99Ms     int64     `json:"verdictP99Ms"`
	PendingCount     int       `json:"pendingCount"`
	SSEConnected     int       `json:"sseConnected"`
	ErrorRatePct     float64   `json:"errorRatePct"`
}

type ArenaHealthStatus struct {
	Reachable bool      `json:"reachable"`
	Status    string    `json:"status,omitempty"`
	LatencyMs int64     `json:"latencyMs"`
	RssMb     float64   `json:"rssMb,omitempty"`
	Error     string    `json:"error,omitempty"`
	CheckedAt time.Time `json:"checkedAt,omitempty"`
}

type SidecarHealthStatus struct {
	Configured bool           `json:"configured"`
	Reachable  bool           `json:"reachable"`
	LatencyMs  int64          `json:"latencyMs"`
	Payload    map[string]any `json:"payload,omitempty"`
	Error      string         `json:"error,omitempty"`
	CheckedAt  time.Time      `json:"checkedAt,omitempty"`
}

type ParityStatus struct {
	Configured    bool      `json:"configured"`
	Matched       bool      `json:"matched"`
	CloudTeams    int       `json:"cloudTeams"`
	LanTeams      int       `json:"lanTeams"`
	MismatchCount int       `json:"mismatchCount"`
	Error         string    `json:"error,omitempty"`
	CheckedAt     time.Time `json:"checkedAt,omitempty"`
}

type Stats struct {
	SubmitAttempts      int64            `json:"submitAttempts"`
	SubmittedOK         int64            `json:"submittedOk"`
	SubmitRateLimited   int64            `json:"submitRateLimited"`
	SubmitClientErrors  int64            `json:"submitClientErrors"`
	SubmitServerErrors  int64            `json:"submitServerErrors"`
	SubmitNetworkErrors int64            `json:"submitNetworkErrors"`
	DedupVerified       int64            `json:"dedupVerified"`
	VerdictsReceived    int64            `json:"verdictsReceived"`
	VerdictsMatched     int64            `json:"verdictsMatched"`
	VerdictsMismatched  int64            `json:"verdictsMismatched"`
	PendingCount        int              `json:"pendingCount"`
	SubmitP50Ms         int64            `json:"submitP50Ms"`
	SubmitP95Ms         int64            `json:"submitP95Ms"`
	SubmitP99Ms         int64            `json:"submitP99Ms"`
	VerdictP50Ms        int64            `json:"verdictP50Ms"`
	VerdictP95Ms        int64            `json:"verdictP95Ms"`
	VerdictP99Ms        int64            `json:"verdictP99Ms"`
	ScoreboardDeltas    int64            `json:"scoreboardDeltas"`
	ScoreboardLagP95Ms  int64            `json:"scoreboardLagP95Ms"`
	SSEConnected        int              `json:"sseConnected"`
	SSEEvicted          int64            `json:"sseEvicted"`
	SSEReconnects       int64            `json:"sseReconnects"`
	IdeOK               int64            `json:"ideOk"`
	IdeShed503          int64            `json:"ideShed503"`
	IdeRateLimited429   int64            `json:"ideRateLimited429"`
	IdeErrors           int64            `json:"ideErrors"`
	PollRequests        int64            `json:"pollRequests"`
	PollConditional     int64            `json:"pollConditional"`
	Poll304             int64            `json:"poll304"`
	PollErrors          int64            `json:"pollErrors"`
	ReadPollErrors      int64            `json:"readPollErrors"`
	LowChurnPollCond    int64            `json:"lowChurnPollCond"`
	LowChurnPoll304     int64            `json:"lowChurnPoll304"`
	LowChurnCacheHitPct float64          `json:"lowChurnCacheHitPct"`
	CacheHitRatioPct    float64          `json:"cacheHitRatioPct"`
	StateP95Ms          int64            `json:"stateP95Ms"`
	ScoreboardP95Ms     int64            `json:"scoreboardP95Ms"`
	PdfRequests         int64            `json:"pdfRequests"`
	PdfErrors           int64            `json:"pdfErrors"`
	ErrorRatePct        float64          `json:"errorRatePct"`
	VerdictCounts       map[string]int64 `json:"verdictCounts"`
}

// ErrEngineRunning is returned when an operation (such as swapping manifests) requires stopping load first.
var ErrEngineRunning = fmt.Errorf("engine is running; stop load first")

type ManifestSummary struct {
	Loaded               bool   `json:"loaded"`
	ContestID            string `json:"contestId,omitempty"`
	ContestSlug          string `json:"contestSlug,omitempty"`
	ContestTitle         string `json:"contestTitle,omitempty"`
	TargetURL            string `json:"targetUrl,omitempty"`
	LanURL               string `json:"lanUrl,omitempty"`
	ToxiproxyURL         string `json:"toxiproxyUrl,omitempty"`
	ToxiproxyLanHost     string `json:"toxiproxyLanHost,omitempty"`
	CasProxyURL          string `json:"casProxyUrl,omitempty"`
	ClusterSyncHealthURL string `json:"clusterSyncHealthUrl,omitempty"`
	ProblemCount         int    `json:"problemCount"`
	TeamCount            int    `json:"teamCount"`
	HasWorkerTokens      bool   `json:"hasWorkerTokens"`
	HasArenaControl      bool   `json:"hasArenaControl"`
	HasTelemetryBridge   bool   `json:"hasTelemetryBridge"`
}

// Snapshot is the complete JSON payload returned by GET /api/state to the Live Web UI.
type Snapshot struct {
	Now               time.Time                       `json:"now"`
	Running           bool                            `json:"running"`
	StartedAt         *time.Time                      `json:"startedAt,omitempty"`
	ActiveScenario    string                          `json:"activeScenario,omitempty"`
	Config            LoadConfig                      `json:"config"`
	ManifestSummary   ManifestSummary                 `json:"manifest"`
	Stats             Stats                           `json:"stats"`
	Series            []MetricSample                  `json:"series"`
	Invariants        []InvariantCheck                `json:"invariants"`
	ArenaHealth       ArenaHealthStatus               `json:"arenaHealth"`
	ArenaControl      *ArenaControlStatus             `json:"arenaControl,omitempty"`
	TelemetryBridge   TelemetryBridgeStatus           `json:"telemetryBridge"`
	LanHealth         SidecarHealthStatus             `json:"lanHealth"`
	CasProxyHealth    SidecarHealthStatus             `json:"casProxyHealth"`
	ClusterSyncHealth SidecarHealthStatus             `json:"clusterSyncHealth"`
	Parity            ParityStatus                    `json:"parity"`
	Zombie            ZombieStatus                    `json:"zombie"`
	Toxiproxy         map[string]toxiproxy.ProxyState `json:"toxiproxy,omitempty"`
	BreakingPoint     *BreakingPoint                  `json:"breakingPoint,omitempty"`
	VerdictMismatches []VerdictMismatch               `json:"verdictMismatches,omitempty"`
	Events            []EventLogEntry                 `json:"events"`
}

type trackedSubmission struct {
	SubmissionID    string
	SolutionID      string
	ExpectedVerdict string
	SubmittedAt     time.Time
	Resolved        bool
	ActualVerdict   string
}

type latencyRing struct {
	vals  []int64
	idx   int
	count int
}

func newLatencyRing(capSize int) latencyRing {
	return latencyRing{vals: make([]int64, capSize)}
}

func (r *latencyRing) add(ms int64) {
	if ms < 0 {
		ms = 0
	}
	r.vals[r.idx] = ms
	r.idx = (r.idx + 1) % len(r.vals)
	if r.count < len(r.vals) {
		r.count++
	}
}

func (r *latencyRing) percentiles() (p50, p95, p99 int64) {
	if r.count == 0 {
		return 0, 0, 0
	}
	cp := make([]int64, r.count)
	copy(cp, r.vals[:r.count])
	sort.Slice(cp, func(i, j int) bool { return cp[i] < cp[j] })
	at := func(pct float64) int64 {
		pos := int(float64(len(cp)-1) * pct)
		if pos < 0 {
			pos = 0
		}
		if pos >= len(cp) {
			pos = len(cp) - 1
		}
		return cp[pos]
	}
	return at(0.50), at(0.95), at(0.99)
}

func (r *latencyRing) reset() {
	r.idx = 0
	r.count = 0
}

// Engine orchestrates real load generation, SSE spectator pools, chaos faults, zombie workers,
// and correctness invariant verification.
type Engine struct {
	httpClient *http.Client
	sseClient  *http.Client

	lifecycleMu sync.Mutex // serializes Start / StopLoad / Close / SetManifest transitions
	mu          sync.RWMutex
	closed      bool
	manifest    *Manifest
	toxi        *toxiproxy.Client
	cfg         LoadConfig

	running        bool
	startedAt      *time.Time
	activeScenario string
	runCtx         context.Context
	runCancel      context.CancelFunc
	runWg          sync.WaitGroup
	burstWg        sync.WaitGroup

	// Optional CLI override for Arena live telemetry bridge
	telemetryURLOverride   string
	telemetryTokenOverride string
	telemetryBridge        TelemetryBridgeStatus
	telemetryInFlight      atomic.Bool
	discoveredPdfURL       string
	arenaControl           *ArenaControlStatus

	// Background health sampler lifecycle
	bgCancel context.CancelFunc
	bgWg     sync.WaitGroup

	// SSE dynamic pool management (protected by sseMu)
	sseMu          sync.Mutex
	sseCancels     []context.CancelFunc
	sseWg          sync.WaitGroup
	coveredTeamCap atomic.Int64 // number of leading teams with active SSE verdict listeners

	// Metrics & tracked submissions
	nonceCounter atomic.Int64
	teamCursor   atomic.Uint64
	probCursor   atomic.Uint64
	pollCursor   atomic.Uint64
	sseConnected atomic.Int64

	submitAttempts      int64
	submittedOK         int64
	submitRateLimited   int64
	submitClientErrors  int64
	submitServerErrors  int64
	submitNetworkErrors int64
	dedupVerified       int64
	verdictsReceived    int64
	verdictsMatched     int64
	verdictsMismatched  int64
	scoreboardDeltas    int64
	lastDeltaSeq        int64
	sseEvicted          int64
	sseReconnects       int64
	ideOK               int64
	ideShed503          int64
	ideRateLimited429   int64
	ideErrors           int64
	pollRequests        int64
	pollConditional     int64
	poll304             int64
	pollErrors          int64
	lowChurnPollCond    int64
	lowChurnPoll304     int64
	statePollCount      int64
	statePoll304        int64
	statePollErr        int64
	boardPollCount      int64
	boardPoll304        int64
	boardPollErr        int64
	clarsPollCount      int64
	clarsPoll304        int64
	clarsPollErr        int64
	pdfRequests         int64
	pdfErrors           int64
	verdictCounts       map[string]int64
	submitLat           latencyRing
	verdictLat          latencyRing
	scoreboardLagLat    latencyRing
	stateLat            latencyRing
	scoreboardLat       latencyRing
	trackedSubs         map[string]*trackedSubmission
	trackedOrder        []string
	mismatches          []VerdictMismatch
	series              []MetricSample
	prevSubmittedSample int64
	prevSampleAt        time.Time
	events              []EventLogEntry
	breakingPoint       *BreakingPoint

	// Cached live telemetry from 2s background health sampler
	arenaHealth       ArenaHealthStatus
	lanHealth         SidecarHealthStatus
	casProxyHealth    SidecarHealthStatus
	clusterSyncHealth SidecarHealthStatus
	parity            ParityStatus
	toxiProxies       map[string]toxiproxy.ProxyState

	zombie zombieController
}

// New creates a new ICPC Lab Engine. manifest may be nil until loaded later.
func New(m *Manifest) (*Engine, error) {
	tr := &http.Transport{
		MaxIdleConns:        512,
		MaxIdleConnsPerHost: 256,
		IdleConnTimeout:     60 * time.Second,
	}
	sseTr := &http.Transport{
		MaxIdleConns:          2600,
		MaxIdleConnsPerHost:   2600,
		IdleConnTimeout:       120 * time.Second,
		ResponseHeaderTimeout: 10 * time.Second,
	}

	e := &Engine{
		httpClient: &http.Client{
			Transport: tr,
			Timeout:   20 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		sseClient: &http.Client{
			Transport: sseTr,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		cfg:              DefaultLoadConfig(),
		verdictCounts:    map[string]int64{},
		submitLat:        newLatencyRing(maxLatencyWindow),
		verdictLat:       newLatencyRing(maxLatencyWindow),
		scoreboardLagLat: newLatencyRing(maxLatencyWindow),
		stateLat:         newLatencyRing(maxLatencyWindow),
		scoreboardLat:    newLatencyRing(maxLatencyWindow),
		trackedSubs:      map[string]*trackedSubmission{},
		prevSampleAt:     time.Now(),
	}

	if m != nil {
		if err := e.SetManifest(m); err != nil {
			return nil, err
		}
	}

	bgCtx, bgCancel := context.WithCancel(context.Background())
	e.bgCancel = bgCancel
	e.bgWg.Add(1)
	go e.healthSamplerLoop(bgCtx)

	return e, nil
}

// Close stops all active load, SSE streams, zombie workers, and background pollers.
func (e *Engine) Close() {
	e.lifecycleMu.Lock()
	e.mu.Lock()
	e.closed = true
	e.mu.Unlock()
	e.stopLoadLocked(false)
	e.lifecycleMu.Unlock()

	e.burstWg.Wait()
	e.reconcileSSEPool(0)
	e.sseWg.Wait()
	e.zombie.Stop()
	if e.bgCancel != nil {
		e.bgCancel()
	}
	e.bgWg.Wait()
	e.httpClient.CloseIdleConnections()
	e.sseClient.CloseIdleConnections()
}

func (e *Engine) setManifest(m *Manifest, onlyIfEmpty bool) (bool, error) {
	if err := m.Validate(); err != nil {
		return false, err
	}
	var tc *toxiproxy.Client
	if m.ToxiproxyURL != "" {
		var err error
		tc, err = toxiproxy.New(m.ToxiproxyURL)
		if err != nil {
			return false, err
		}
	}
	cp := *m
	cp.Problems = append([]ProblemRef(nil), m.Problems...)
	cp.Teams = append([]TeamRef(nil), m.Teams...)

	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()

	// Wait for any standalone TriggerBurst goroutines tied to the prior manifest before swapping.
	e.burstWg.Wait()

	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return false, fmt.Errorf("engine is closed")
	}
	if e.running {
		e.mu.Unlock()
		return false, ErrEngineRunning
	}
	if onlyIfEmpty && e.manifest != nil {
		e.mu.Unlock()
		return false, nil
	}
	replacing := e.manifest != nil
	e.manifest = &cp
	e.toxi = tc
	e.discoveredPdfURL = ""
	e.arenaControl = nil
	e.telemetryBridge = TelemetryBridgeStatus{}
	e.arenaHealth = ArenaHealthStatus{}
	e.lanHealth = SidecarHealthStatus{}
	e.casProxyHealth = SidecarHealthStatus{}
	e.clusterSyncHealth = SidecarHealthStatus{}
	e.parity = ParityStatus{}
	e.toxiProxies = nil
	if replacing {
		e.resetStatsLocked()
	}
	e.mu.Unlock()

	// Tear down any lingering SSE watchers or zombie worker tied to a previous contest manifest.
	e.zombie.Stop()
	e.reconcileSSEPool(0)

	e.addEvent("info", fmt.Sprintf("Loaded manifest for contest %q (%d problems, %d teams) -> %s", cp.ContestSlug, len(cp.Problems), len(cp.Teams), cp.TargetURL))
	return true, nil
}

func (e *Engine) SetManifest(m *Manifest) error {
	_, err := e.setManifest(m, false)
	return err
}

// SetManifestIfEmpty atomically installs m only if no manifest is currently loaded.
func (e *Engine) SetManifestIfEmpty(m *Manifest) (bool, error) {
	return e.setManifest(m, true)
}

// Manifest returns a copy of the loaded manifest (or nil if none).
func (e *Engine) Manifest() *Manifest {
	e.mu.RLock()
	defer e.mu.RUnlock()
	if e.manifest == nil {
		return nil
	}
	cp := *e.manifest
	cp.Problems = append([]ProblemRef(nil), e.manifest.Problems...)
	cp.Teams = append([]TeamRef(nil), e.manifest.Teams...)
	return &cp
}

func (e *Engine) addEvent(level, msg string) {
	e.mu.Lock()
	e.events = append(e.events, EventLogEntry{
		At:      time.Now().UTC(),
		Level:   level,
		Message: msg,
	})
	if len(e.events) > maxEventLogKept {
		e.events = e.events[len(e.events)-maxEventLogKept:]
	}
	e.mu.Unlock()
}

func (e *Engine) desiredSSECountLocked() int {
	if e.closed || e.manifest == nil || len(e.manifest.Teams) == 0 {
		return 0
	}
	teamCount := len(e.manifest.Teams)
	minWatchers := teamCount
	if minWatchers > maxVerdictWatchers {
		minWatchers = maxVerdictWatchers
	}
	if !e.running {
		// While stopped with pending verdicts draining, keep lightweight team verdict watchers open
		// so in-flight submissions can complete and pass Invariant #1 cleanly.
		if e.countPendingLocked() > 0 {
			return minWatchers
		}
		return 0
	}
	target := e.cfg.SpectatorCount
	if target < minWatchers {
		// Always keep at least min(teamCount, minVerdictWatchers) active SSE watchers when running
		// so every submitting team receives real submission_verdict events even if SpectatorCount=0.
		floor := teamCount
		if floor > minVerdictWatchers {
			floor = minVerdictWatchers
		}
		if target < floor {
			target = floor
		}
	}
	return target
}

func (e *Engine) UpdateConfig(cfg LoadConfig) LoadConfig {
	cfg.Clamp()
	e.mu.Lock()
	e.cfg = cfg
	targetSSE := e.desiredSSECountLocked()
	e.mu.Unlock()
	e.reconcileSSEPool(targetSSE)
	return cfg
}

func (e *Engine) resetStatsLocked() {
	e.submitAttempts = 0
	e.submittedOK = 0
	e.submitRateLimited = 0
	e.submitClientErrors = 0
	e.submitServerErrors = 0
	e.submitNetworkErrors = 0
	e.dedupVerified = 0
	e.verdictsReceived = 0
	e.verdictsMatched = 0
	e.verdictsMismatched = 0
	e.scoreboardDeltas = 0
	e.lastDeltaSeq = 0
	e.sseEvicted = 0
	e.sseReconnects = 0
	e.ideOK = 0
	e.ideShed503 = 0
	e.ideRateLimited429 = 0
	e.ideErrors = 0
	e.pollRequests = 0
	e.pollConditional = 0
	e.poll304 = 0
	e.pollErrors = 0
	e.lowChurnPollCond = 0
	e.lowChurnPoll304 = 0
	e.statePollCount = 0
	e.statePoll304 = 0
	e.statePollErr = 0
	e.boardPollCount = 0
	e.boardPoll304 = 0
	e.boardPollErr = 0
	e.clarsPollCount = 0
	e.clarsPoll304 = 0
	e.clarsPollErr = 0
	e.pdfRequests = 0
	e.pdfErrors = 0
	e.verdictCounts = map[string]int64{}
	e.submitLat.reset()
	e.verdictLat.reset()
	e.scoreboardLagLat.reset()
	e.stateLat.reset()
	e.scoreboardLat.reset()
	e.trackedSubs = map[string]*trackedSubmission{}
	e.trackedOrder = nil
	e.mismatches = nil
	e.series = nil
	e.prevSubmittedSample = 0
	e.prevSampleAt = time.Now()
	e.breakingPoint = nil
}

func (e *Engine) ResetStats() {
	e.mu.Lock()
	e.resetStatsLocked()
	targetSSE := e.desiredSSECountLocked()
	e.mu.Unlock()
	e.reconcileSSEPool(targetSSE)
	e.addEvent("info", "Metrics & invariants reset")
}

// Start begins live load generation and SSE spectator simulation.
func (e *Engine) Start() error {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	_, err := e.startLocked(false)
	return err
}

// startLocked starts load loops if not already running; if already running and triggerPDFIfRunning is true,
// launches a bounded PDF kickoff wave tracked on runWg under lifecycleMu so Start and scenario switches never race.
func (e *Engine) startLocked(triggerPDFIfRunning bool) (alreadyRunning bool, err error) {
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return false, fmt.Errorf("engine is closed")
	}
	if e.manifest == nil {
		e.mu.Unlock()
		return false, fmt.Errorf("no lab manifest loaded — upload .lab-manifest.json in the UI or run start-lab.sh first")
	}
	if len(e.manifest.Teams) == 0 || len(e.manifest.Problems) == 0 {
		e.mu.Unlock()
		return false, fmt.Errorf("manifest must include at least 1 team and 1 problem")
	}
	if e.running {
		ctx := e.runCtx
		launchPDF := triggerPDFIfRunning && ctx != nil
		if launchPDF {
			e.runWg.Add(1)
		}
		e.mu.Unlock()
		if launchPDF {
			go func() {
				defer e.runWg.Done()
				e.firePDFKickoff(ctx)
			}()
		}
		return true, nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	now := time.Now().UTC()
	e.running = true
	e.startedAt = &now
	e.runCtx = ctx
	e.runCancel = cancel
	fetchPDF := e.cfg.FetchPDF
	if fetchPDF {
		e.runWg.Add(5)
	} else {
		e.runWg.Add(4)
	}
	subsPerMin := e.cfg.SubsPerMin
	specTarget := e.cfg.SpectatorCount
	idePerMin := e.cfg.IdeRunsPerMin
	desiredSSE := e.desiredSSECountLocked()
	e.mu.Unlock()

	e.addEvent("success", fmt.Sprintf("Started live load (%d subs/min, %d spectators, %d IDE/min)", subsPerMin, specTarget, idePerMin))

	e.reconcileSSEPool(desiredSSE)

	go e.submitterLoop(ctx)
	go e.ideLoop(ctx)
	go e.autoRampLoop(ctx)
	go e.etagPollerLoop(ctx)

	if fetchPDF {
		go func() {
			defer e.runWg.Done()
			e.firePDFKickoff(ctx)
		}()
	}

	return false, nil
}

// StopLoad halts new submission/IDE/auto-ramp generation while keeping verdict SSE watchers alive
// until in-flight pending submissions drain (or Close() is called), and pushes final telemetry.
func (e *Engine) StopLoad() {
	e.lifecycleMu.Lock()
	e.stopLoadLocked(true)
	e.lifecycleMu.Unlock()
}

// StopLoadNoFinal halts traffic generation without pushing final telemetry yet (used before headless drainWait).
func (e *Engine) StopLoadNoFinal() {
	e.lifecycleMu.Lock()
	e.stopLoadLocked(false)
	e.lifecycleMu.Unlock()
}

func (e *Engine) stopLoadLocked(pushFinal bool) {
	e.mu.Lock()
	if !e.running {
		e.mu.Unlock()
		return
	}
	cancel := e.runCancel
	e.runCancel = nil
	e.runCtx = nil
	e.running = false
	e.activeScenario = ""
	drainSSE := e.desiredSSECountLocked()
	e.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	e.runWg.Wait()
	e.reconcileSSEPool(drainSSE)
	e.addEvent("info", "Stopped load generation")
	if pushFinal {
		e.PushTelemetryNow(context.Background(), true)
	}
}

// Stop halts load generation (keeping lightweight verdict watchers only while pending > 0).
func (e *Engine) Stop() {
	e.StopLoad()
}

func (e *Engine) submitterLoop(ctx context.Context) {
	defer e.runWg.Done()
	rng := rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), 0x9e3779b97f4a7c15))
	sem := make(chan struct{}, 64)

	for ctx.Err() == nil {
		e.mu.RLock()
		rpm := e.cfg.SubsPerMin
		e.mu.RUnlock()

		if rpm <= 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(250 * time.Millisecond):
			}
			continue
		}

		interval := time.Minute / time.Duration(rpm)
		if interval < 20*time.Millisecond {
			interval = 20 * time.Millisecond
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}

		select {
		case sem <- struct{}{}:
			seedA := rng.Uint64()
			seedB := rng.Uint64()
			e.runWg.Add(1)
			go func() {
				defer e.runWg.Done()
				defer func() { <-sem }()
				localRng := rand.New(rand.NewPCG(seedA, seedB))
				e.fireOneSubmission(ctx, localRng, nil)
			}()
		default:
			// Backpressure guard so runaway submit goroutines can never OOM icpc-lab itself.
		}
	}
}

func (e *Engine) pickTargetURL(rng *rand.Rand) (string, *Manifest) {
	e.mu.RLock()
	m := e.manifest
	lanRatio := e.cfg.TargetRatioLanPct
	e.mu.RUnlock()
	if m == nil {
		return "", nil
	}
	if m.LanURL != "" && lanRatio > 0 && rng.IntN(100) < lanRatio {
		return m.LanURL, m
	}
	return m.TargetURL, m
}

func (e *Engine) fireOneSubmission(ctx context.Context, rng *rand.Rand, overrideMix *corpus.Mix) {
	targetURL, m := e.pickTargetURL(rng)
	if m == nil || len(m.Teams) == 0 || len(m.Problems) == 0 {
		return
	}

	e.mu.RLock()
	mix := e.cfg.Mix
	reuseMemo := e.cfg.ReuseMemo
	dupRetryPct := e.cfg.DupRetryPct
	e.mu.RUnlock()
	if overrideMix != nil {
		mix = *overrideMix
	}

	// Pick from teams covered by active SSE verdict watchers so Arena's team-scoped
	// submission_verdict SSE events always deliver back to the accuracy tracker.
	teamPoolLen := len(m.Teams)
	if covered := int(e.coveredTeamCap.Load()); covered > 0 && covered < teamPoolLen {
		teamPoolLen = covered
	}
	team := m.Teams[int(e.teamCursor.Add(1)-1)%teamPoolLen]
	prob := m.Problems[int(e.probCursor.Add(1)-1)%len(m.Problems)]
	nonce := e.nonceCounter.Add(1)
	sol := corpus.PickSolution(mix, rng, nonce, reuseMemo)
	dedupKey := fmt.Sprintf("lab-%d-%d", time.Now().UnixMilli(), nonce)

	payload := map[string]any{
		"problemId":      prob.ID,
		"language":       sol.Language,
		"code":           sol.Code,
		"allowDuplicate": true,
		"clientDedupKey": dedupKey,
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return
	}

	endpoint := fmt.Sprintf("%s/api/icpc/%s/submit", targetURL, url.PathEscape(m.ContestSlug))
	start := time.Now()

	e.mu.Lock()
	e.submitAttempts++
	e.mu.Unlock()

	subID, initVerdict, statusCode, netErr := e.postSubmit(ctx, endpoint, team.BearerToken, rawBody)
	elapsedMs := time.Since(start).Milliseconds()

	e.mu.Lock()
	e.submitLat.add(elapsedMs)
	if netErr != nil {
		e.submitNetworkErrors++
		e.mu.Unlock()
		return
	}
	switch {
	case statusCode >= 200 && statusCode < 300:
		e.submittedOK++
		if subID != "" {
			e.trackSubmissionLocked(subID, sol.ID, sol.ExpectedVerdict, start)
		}
	case statusCode == http.StatusTooManyRequests:
		e.submitRateLimited++
	case statusCode >= 500:
		e.submitServerErrors++
	default:
		e.submitClientErrors++
	}
	e.mu.Unlock()

	// If Arena returned an immediate final verdict (e.g. memoized solution), record it right away
	// so it is never lost if SSE fired synchronously before trackSubmissionLocked ran.
	if statusCode >= 200 && statusCode < 300 && subID != "" && initVerdict != "" && !strings.EqualFold(initVerdict, "PENDING") {
		e.recordVerdict(subID, initVerdict, time.Now())
	}

	// Optionally exercise idempotent failover retry with identical clientDedupKey
	if statusCode >= 200 && statusCode < 300 && subID != "" && dupRetryPct > 0 && rng.IntN(100) < dupRetryPct {
		retryID, _, retryCode, retryErr := e.postSubmit(ctx, endpoint, team.BearerToken, rawBody)
		if retryErr == nil && retryCode >= 200 && retryCode < 300 && retryID == subID {
			e.mu.Lock()
			e.dedupVerified++
			e.mu.Unlock()
		}
	}
}

func (e *Engine) postSubmit(ctx context.Context, endpoint, bearer string, rawBody []byte) (string, string, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBody))
	if err != nil {
		return "", "", 0, err
	}
	req.Header.Set("Authorization", "Bearer "+bearer)
	req.Header.Set("Content-Type", "application/json")
	resp, err := e.httpClient.Do(req)
	if err != nil {
		return "", "", 0, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 128*1024))
	var parsed struct {
		OK         bool `json:"ok"`
		Submission struct {
			ID      string `json:"id"`
			Verdict string `json:"verdict"`
		} `json:"submission"`
	}
	_ = json.Unmarshal(body, &parsed)
	return parsed.Submission.ID, parsed.Submission.Verdict, resp.StatusCode, nil
}

func (e *Engine) trackSubmissionLocked(subID, solID, expected string, submittedAt time.Time) {
	if _, exists := e.trackedSubs[subID]; exists {
		return
	}
	e.trackedSubs[subID] = &trackedSubmission{
		SubmissionID:    subID,
		SolutionID:      solID,
		ExpectedVerdict: expected,
		SubmittedAt:     submittedAt,
	}
	e.trackedOrder = append(e.trackedOrder, subID)
	if len(e.trackedOrder) > maxTrackedSubs {
		evictID := e.trackedOrder[0]
		e.trackedOrder = e.trackedOrder[1:]
		delete(e.trackedSubs, evictID)
	}
}

func (e *Engine) recordVerdict(subID, actual string, receivedAt time.Time) {
	if subID == "" || actual == "" || strings.EqualFold(actual, "PENDING") {
		return
	}
	normActual := strings.ToUpper(strings.TrimSpace(actual))

	e.mu.Lock()
	rec, tracked := e.trackedSubs[subID]
	if !tracked || rec.Resolved {
		e.mu.Unlock()
		return
	}
	rec.Resolved = true
	rec.ActualVerdict = normActual
	e.verdictsReceived++
	e.verdictCounts[normActual]++
	e.verdictLat.add(receivedAt.Sub(rec.SubmittedAt).Milliseconds())
	if strings.EqualFold(rec.ExpectedVerdict, normActual) {
		e.verdictsMatched++
	} else {
		e.verdictsMismatched++
		if len(e.mismatches) < maxMismatchesKept {
			e.mismatches = append(e.mismatches, VerdictMismatch{
				SubmissionID: subID,
				SolutionID:   rec.SolutionID,
				Expected:     rec.ExpectedVerdict,
				Actual:       normActual,
				At:           receivedAt.UTC(),
			})
		}
	}
	// If load is stopped and the very last pending submission just resolved, re-evaluate desired SSE pool.
	shouldWindDown := !e.running && e.countPendingLocked() == 0
	e.mu.Unlock()

	if shouldWindDown {
		go e.reconcileSSEPoolDesired()
	}
}

// TriggerBurst fires a realistic one-click spike ("minute_zero", "freeze_panic", or "ide_storm").
func (e *Engine) TriggerBurst(kind string) (int, error) {
	if kind != "minute_zero" && kind != "freeze_panic" && kind != "ide_storm" {
		return 0, fmt.Errorf("unknown burst kind %q", kind)
	}

	// Check closed & reserve burstWg under RLock so Close() (which holds Lock before Wait)
	// can never race burstWg.Add(1) against burstWg.Wait().
	e.mu.RLock()
	if e.closed {
		e.mu.RUnlock()
		return 0, fmt.Errorf("engine is closed")
	}
	m := e.manifest
	if m == nil || len(m.Teams) == 0 || len(m.Problems) == 0 {
		e.mu.RUnlock()
		return 0, fmt.Errorf("no manifest loaded with teams and problems")
	}
	teamCount := len(m.Teams)
	e.burstWg.Add(1)
	e.mu.RUnlock()

	// Ensure verdict watchers are active for standalone bursts even when steady load is Idle.
	if kind == "minute_zero" || kind == "freeze_panic" {
		watchers := teamCount
		if watchers > maxVerdictWatchers {
			watchers = maxVerdictWatchers
		}
		e.sseMu.Lock()
		curSSE := len(e.sseCancels)
		e.sseMu.Unlock()
		if curSSE < watchers {
			e.reconcileSSEPool(watchers)
		}
	}

	switch kind {
	case "minute_zero":
		count := teamCount
		if count > 120 {
			count = 120
		}
		if count < 10 {
			count = 10
		}
		e.addEvent("warn", fmt.Sprintf("Burst triggered: Minute 0:00 Spike (%d submissions)", count))
		go func() {
			defer e.burstWg.Done()
			e.fireBurst(count, nil)
		}()
		return count, nil

	case "freeze_panic":
		count := teamCount
		if count > 100 {
			count = 100
		}
		if count < 12 {
			count = 12
		}
		panicMix := corpus.Mix{AC: 25, WA: 35, TLE: 15, MLE: 5, RTE: 5, CE: 5, GrayZone: 5, Killer: 5}
		e.addEvent("warn", fmt.Sprintf("Burst triggered: Last-10-Min Freeze Panic (%d submissions)", count))
		go func() {
			defer e.burstWg.Done()
			e.fireBurst(count, &panicMix)
		}()
		return count, nil

	default: // ide_storm
		count := 40
		e.addEvent("warn", fmt.Sprintf("Burst triggered: Public IDE Storm (%d runs)", count))
		go func() {
			defer e.burstWg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
			defer cancel()
			sem := make(chan struct{}, 16)
			var wg sync.WaitGroup
			for i := 0; i < count; i++ {
				if ctx.Err() != nil {
					break
				}
				sem <- struct{}{}
				wg.Add(1)
				go func() {
					defer wg.Done()
					defer func() { <-sem }()
					e.fireOneIdeRun(ctx)
				}()
				select {
				case <-ctx.Done():
				case <-time.After(50 * time.Millisecond):
				}
			}
			wg.Wait()
		}()
		return count, nil
	}
}

func (e *Engine) fireBurst(count int, mix *corpus.Mix) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	rng := rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), 0xa0761d6478bd642f))
	sem := make(chan struct{}, 32)
	var wg sync.WaitGroup
	for i := 0; i < count; i++ {
		if ctx.Err() != nil {
			break
		}
		sem <- struct{}{}
		wg.Add(1)
		s1, s2 := rng.Uint64(), rng.Uint64()
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			localRng := rand.New(rand.NewPCG(s1, s2))
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Duration(localRng.IntN(1200)) * time.Millisecond):
			}
			e.fireOneSubmission(ctx, localRng, mix)
		}()
	}
	wg.Wait()
}

func (e *Engine) ideLoop(ctx context.Context) {
	defer e.runWg.Done()
	sem := make(chan struct{}, 32)
	for ctx.Err() == nil {
		e.mu.RLock()
		rpm := e.cfg.IdeRunsPerMin
		e.mu.RUnlock()
		if rpm <= 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(500 * time.Millisecond):
			}
			continue
		}
		interval := time.Minute / time.Duration(rpm)
		if interval < 100*time.Millisecond {
			interval = 100 * time.Millisecond
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}
		select {
		case sem <- struct{}{}:
			e.runWg.Add(1)
			go func() {
				defer e.runWg.Done()
				defer func() { <-sem }()
				e.fireOneIdeRun(ctx)
			}()
		default:
			// Backpressure cap for IDE runner load
		}
	}
}

func (e *Engine) fireOneIdeRun(ctx context.Context) {
	e.mu.RLock()
	m := e.manifest
	e.mu.RUnlock()
	if m == nil {
		return
	}
	body, _ := json.Marshal(map[string]any{
		"language": "cpp",
		"code":     "#include <iostream>\nint main(){int a,b;if(std::cin>>a>>b)std::cout<<(a+b)<<\"\\n\";}\n",
		"inputs":   []map[string]string{{"input": "3 4\n", "expected": "7"}},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.TargetURL+"/api/ide/public-run", bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", m.TargetURL)
	resp, err := e.httpClient.Do(req)
	if err != nil {
		if ctx.Err() == nil {
			e.mu.Lock()
			e.ideErrors++
			e.mu.Unlock()
		}
		return
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 32*1024))

	e.mu.Lock()
	switch resp.StatusCode {
	case http.StatusOK:
		e.ideOK++
	case http.StatusServiceUnavailable:
		e.ideShed503++
	case http.StatusTooManyRequests:
		e.ideRateLimited429++
	default:
		e.ideErrors++
	}
	e.mu.Unlock()
}

func (e *Engine) autoRampLoop(ctx context.Context) {
	defer e.runWg.Done()
	lastStep := time.Now()
	peakStable := 0

	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.mu.RLock()
			cfg := e.cfg
			_, _, vP99 := e.verdictLat.percentiles()
			attempts := e.submitAttempts
			errs := e.submitServerErrors + e.submitNetworkErrors
			e.mu.RUnlock()

			if !cfg.AutoRamp.Enabled {
				lastStep = time.Now()
				continue
			}

			errPct := 0.0
			if attempts >= 10 {
				errPct = float64(errs) * 100.0 / float64(attempts)
			}

			breached := false
			reason := ""
			if attempts >= 10 && errPct > cfg.AutoRamp.MaxErrorRatePct {
				breached = true
				reason = fmt.Sprintf("Error rate %.2f%% exceeded SLO (%.1f%%)", errPct, cfg.AutoRamp.MaxErrorRatePct)
			} else if vP99 > 0 && vP99 > cfg.AutoRamp.MaxP99VerdictMs {
				breached = true
				reason = fmt.Sprintf("p99 verdict latency %dms exceeded SLO (%dms)", vP99, cfg.AutoRamp.MaxP99VerdictMs)
			}

			if breached {
				bp := &BreakingPoint{
					ReachedAt:            time.Now().UTC(),
					PeakStableSubsPerMin: peakStable,
					BreachSubsPerMin:     cfg.SubsPerMin,
					P99VerdictMs:         vP99,
					ErrorRatePct:         errPct,
					Reason:               reason,
				}
				e.mu.Lock()
				e.breakingPoint = bp
				e.cfg.AutoRamp.Enabled = false
				e.mu.Unlock()
				e.addEvent("error", fmt.Sprintf("Auto-Ramp found breaking point at %d subs/min: %s", cfg.SubsPerMin, reason))
				continue
			}

			if time.Since(lastStep) >= time.Duration(cfg.AutoRamp.StepIntervalSec)*time.Second {
				peakStable = cfg.SubsPerMin
				next := cfg.SubsPerMin + cfg.AutoRamp.StepSubsPerMin
				if next > cfg.AutoRamp.MaxSubsPerMin {
					e.mu.Lock()
					e.cfg.AutoRamp.Enabled = false
					e.breakingPoint = &BreakingPoint{
						ReachedAt:            time.Now().UTC(),
						PeakStableSubsPerMin: cfg.SubsPerMin,
						BreachSubsPerMin:     0,
						P99VerdictMs:         vP99,
						ErrorRatePct:         errPct,
						Reason:               fmt.Sprintf("Reached max ramp cap (%d subs/min) cleanly with zero SLO breach!", cfg.AutoRamp.MaxSubsPerMin),
					}
					e.mu.Unlock()
					e.addEvent("success", fmt.Sprintf("Auto-Ramp completed cleanly at %d subs/min!", cfg.AutoRamp.MaxSubsPerMin))
					continue
				}
				e.mu.Lock()
				e.cfg.SubsPerMin = next
				e.mu.Unlock()
				lastStep = time.Now()
				e.addEvent("info", fmt.Sprintf("Auto-Ramp stepped load -> %d subs/min (p99=%dms, err=%.2f%%)", next, vP99, errPct))
			}
		}
	}
}

// reconcileSSEPoolDesired recomputes the desired SSE count under sseMu -> mu.RLock so an
// asynchronous drain wind-down can never tear down a newly started run's SSE pool.
func (e *Engine) reconcileSSEPoolDesired() {
	e.sseMu.Lock()
	defer e.sseMu.Unlock()

	e.mu.RLock()
	target := e.desiredSSECountLocked()
	m := e.manifest
	e.mu.RUnlock()

	e.reconcileSSEPoolLocked(target, m)
}

// reconcileSSEPool adjusts live SSE spectator goroutines up or down smoothly without leaking on Close.
func (e *Engine) reconcileSSEPool(target int) {
	if target < 0 {
		target = 0
	}
	e.sseMu.Lock()
	defer e.sseMu.Unlock()

	e.mu.RLock()
	closed := e.closed
	m := e.manifest
	e.mu.RUnlock()
	if closed {
		target = 0
	}

	e.reconcileSSEPoolLocked(target, m)
}

func (e *Engine) reconcileSSEPoolLocked(target int, m *Manifest) {
	for len(e.sseCancels) > target {
		last := e.sseCancels[len(e.sseCancels)-1]
		e.sseCancels = e.sseCancels[:len(e.sseCancels)-1]
		last()
	}

	if m == nil || len(m.Teams) == 0 {
		e.coveredTeamCap.Store(0)
		return
	}

	for len(e.sseCancels) < target {
		idx := len(e.sseCancels)
		team := m.Teams[idx%len(m.Teams)]
		ctx, cancel := context.WithCancel(context.Background())
		e.sseCancels = append(e.sseCancels, cancel)
		e.sseWg.Add(1)
		go e.runSSEClient(ctx, idx, m.TargetURL, m.ContestSlug, team)
	}

	e.mu.RLock()
	hiddenPct := e.cfg.HiddenTabPct
	e.mu.RUnlock()

	covered := len(e.sseCancels)
	if covered > len(m.Teams) {
		covered = len(m.Teams)
	}
	// When HiddenTabPct > 0, reserve the leading (100 - hiddenPct)% of connected teams as
	// always-visible verdict watchers (used by fireOneSubmission) so the trailing hiddenPct%
	// of SSE streams genuinely cycle hidden-tab disconnects even when SpectatorCount == len(Teams).
	if hiddenPct > 0 && len(e.sseCancels) > 1 {
		visible := (len(e.sseCancels) * (100 - hiddenPct)) / 100
		if visible < 1 {
			visible = 1
		}
		if visible >= len(e.sseCancels) {
			visible = len(e.sseCancels) - 1
		}
		if visible < covered {
			covered = visible
		}
	}
	e.coveredTeamCap.Store(int64(covered))
}

func (e *Engine) runSSEClient(ctx context.Context, clientIdx int, targetURL, slug string, team TeamRef) {
	defer e.sseWg.Done()
	streamURL := fmt.Sprintf("%s/api/icpc/%s/stream", targetURL, url.PathEscape(slug))
	backoff := 500 * time.Millisecond

	for ctx.Err() == nil {
		e.mu.RLock()
		hiddenPct := e.cfg.HiddenTabPct
		e.mu.RUnlock()

		// Primary submitting-team verdict watchers (clientIdx < coveredTeamCap) stay connected
		// so tracked submission_verdict SSE events are never dropped; trailing spectators cycle.
		coveredCap := int(e.coveredTeamCap.Load())
		streamCtx := ctx
		var streamCancel context.CancelFunc
		isHiddenCycle := hiddenPct > 0 && clientIdx >= coveredCap
		if isHiddenCycle {
			// Periodically pause/resume SSE to model contestants alt-tabbing to their IDE.
			cycleDur := time.Duration(12+(clientIdx%10)) * time.Second
			streamCtx, streamCancel = context.WithTimeout(ctx, cycleDur)
		}

		req, err := http.NewRequestWithContext(streamCtx, http.MethodGet, streamURL, nil)
		if err != nil {
			if streamCancel != nil {
				streamCancel()
			}
			return
		}
		req.Header.Set("Authorization", "Bearer "+team.BearerToken)
		req.Header.Set("Accept", "text/event-stream")

		resp, err := e.sseClient.Do(req)
		if err != nil {
			intentionalPause := isHiddenCycle && streamCtx.Err() != nil && ctx.Err() == nil
			if streamCancel != nil {
				streamCancel()
			}
			if ctx.Err() != nil {
				return
			}
			if intentionalPause {
				select {
				case <-ctx.Done():
					return
				case <-time.After(2 * time.Second):
					continue
				}
			}
			e.sleepSSEBackoff(ctx, &backoff)
			continue
		}

		if resp.StatusCode != http.StatusOK {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			resp.Body.Close()
			if streamCancel != nil {
				streamCancel()
			}
			e.sleepSSEBackoff(ctx, &backoff)
			continue
		}

		backoff = 500 * time.Millisecond
		e.sseConnected.Add(1)

		scanner := bufio.NewScanner(resp.Body)
		scanner.Buffer(make([]byte, 0, 16*1024), maxSSELineBytes)
		var eventType string
		var dataLines []string

		for scanner.Scan() {
			line := scanner.Text()
			if line == "" {
				if len(dataLines) > 0 {
					e.handleSSEEvent(eventType, strings.Join(dataLines, "\n"))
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

		resp.Body.Close()
		e.sseConnected.Add(-1)

		intentionalPause := isHiddenCycle && streamCtx.Err() != nil && ctx.Err() == nil
		if streamCancel != nil {
			streamCancel()
		}

		if ctx.Err() == nil {
			if intentionalPause {
				select {
				case <-ctx.Done():
					return
				case <-time.After(2 * time.Second):
				}
			} else {
				e.mu.Lock()
				e.sseReconnects++
				e.mu.Unlock()
				e.sleepSSEBackoff(ctx, &backoff)
			}
		}
	}
}

func (e *Engine) sleepSSEBackoff(ctx context.Context, backoff *time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(*backoff):
	}
	*backoff *= 2
	if *backoff > 8*time.Second {
		*backoff = 8 * time.Second
	}
}

func (e *Engine) handleSSEEvent(eventType, data string) {
	now := time.Now()
	switch eventType {
	case "evicted":
		e.mu.Lock()
		e.sseEvicted++
		e.mu.Unlock()
	case "submission_verdict":
		var evt struct {
			SubmissionID string `json:"submissionId"`
			Verdict      string `json:"verdict"`
		}
		if json.Unmarshal([]byte(data), &evt) == nil {
			e.recordVerdict(evt.SubmissionID, evt.Verdict, now)
		}
	case "scoreboard_delta":
		var evt struct {
			At              int64 `json:"at"`
			ScoreboardPatch *struct {
				Seq int64 `json:"seq"`
			} `json:"scoreboardPatch"`
		}
		if json.Unmarshal([]byte(data), &evt) == nil {
			e.mu.Lock()
			// Deduplicate broadcast scoreboard deltas across all spectator sockets by patch seq.
			if evt.ScoreboardPatch != nil && evt.ScoreboardPatch.Seq > 0 {
				if evt.ScoreboardPatch.Seq <= e.lastDeltaSeq {
					e.mu.Unlock()
					return
				}
				e.lastDeltaSeq = evt.ScoreboardPatch.Seq
			}
			e.scoreboardDeltas++
			if evt.At > 0 {
				lag := now.UnixMilli() - evt.At
				if lag >= 0 && lag < 120_000 {
					e.scoreboardLagLat.add(lag)
				}
			}
			e.mu.Unlock()
		}
	}
}

// ApplyChaos applies one-click Toxiproxy network chaos presets.
func (e *Engine) ApplyChaos(ctx context.Context, action string) error {
	e.mu.RLock()
	tc := e.toxi
	e.mu.RUnlock()
	if tc == nil || !tc.Configured() {
		return fmt.Errorf("Toxiproxy is not configured in manifest (start with docker-compose.yml to enable live TCP faults)")
	}

	switch action {
	case "cut_cloud_lan":
		if err := tc.SetEnabled(ctx, "cloud_sync", false); err != nil {
			return err
		}
		e.addEvent("warn", "Chaos ON: Cut Cloud <-> LAN link (simulating ISP blackout)")
	case "restore_cloud_lan":
		if err := tc.SetEnabled(ctx, "cloud_sync", true); err != nil {
			return err
		}
		_ = tc.RemoveToxic(ctx, "cloud_sync", "throttle_5mbps")
		_ = tc.RemoveToxic(ctx, "cloud_sync", "latency_60ms")
		e.addEvent("success", "Chaos OFF: Restored Cloud <-> LAN link")
	case "throttle_uplink":
		if err := tc.SetEnabled(ctx, "cloud_sync", true); err != nil {
			return err
		}
		if err := tc.UpsertToxic(ctx, "cloud_sync", toxiproxy.Toxic{
			Name:       "throttle_5mbps",
			Type:       "bandwidth",
			Stream:     "downstream",
			Toxicity:   1.0,
			Attributes: map[string]any{"rate": 625}, // 625 KB/s = 5 Mbps
		}); err != nil {
			return err
		}
		if err := tc.UpsertToxic(ctx, "cloud_sync", toxiproxy.Toxic{
			Name:       "latency_60ms",
			Type:       "latency",
			Stream:     "downstream",
			Toxicity:   1.0,
			Attributes: map[string]any{"latency": 60, "jitter": 25},
		}); err != nil {
			return err
		}
		e.addEvent("warn", "Chaos ON: Throttled Cloud <-> LAN uplink to 5 Mbps + 60ms latency")
	case "flaky_wifi":
		latToxic := toxiproxy.Toxic{
			Name:       "wifi_latency",
			Type:       "latency",
			Stream:     "downstream",
			Toxicity:   1.0,
			Attributes: map[string]any{"latency": 250, "jitter": 150},
		}
		dropToxic := toxiproxy.Toxic{
			Name:       "wifi_drops",
			Type:       "reset_peer",
			Stream:     "upstream",
			Toxicity:   0.15,
			Attributes: map[string]any{"timeout": 500},
		}
		if err := tc.UpsertToxic(ctx, "worker_ingress", latToxic); err != nil {
			return err
		}
		if err := tc.UpsertToxic(ctx, "worker_ingress", dropToxic); err != nil {
			return err
		}
		// Also degrade cas_proxy link when active so --with-cas-proxy workers experience the same Wi-Fi faults.
		_ = tc.UpsertToxic(ctx, "cas_proxy", latToxic)
		_ = tc.UpsertToxic(ctx, "cas_proxy", dropToxic)
		e.addEvent("warn", "Chaos ON: Flaky Lab Wi-Fi on worker ingress & CAS proxy (250ms ±150ms + 15% drops)")
	case "kill_cas_proxy":
		if err := tc.SetEnabled(ctx, "cas_proxy", false); err != nil {
			return err
		}
		e.addEvent("warn", "Chaos ON: Disabled LAN CAS proxy (testing automatic fallback to Arena)")
	case "restore_cas_proxy":
		if err := tc.SetEnabled(ctx, "cas_proxy", true); err != nil {
			return err
		}
		_ = tc.RemoveToxic(ctx, "cas_proxy", "wifi_latency")
		_ = tc.RemoveToxic(ctx, "cas_proxy", "wifi_drops")
		e.addEvent("success", "Chaos OFF: Restored LAN CAS proxy link")
	case "restore_worker_ingress":
		if err := tc.SetEnabled(ctx, "worker_ingress", true); err != nil {
			return err
		}
		_ = tc.RemoveToxic(ctx, "worker_ingress", "wifi_latency")
		_ = tc.RemoveToxic(ctx, "worker_ingress", "wifi_drops")
		e.addEvent("success", "Chaos OFF: Restored worker ingress link")
	case "reset_all":
		if err := tc.ResetAll(ctx); err != nil {
			return err
		}
		e.addEvent("success", "All Toxiproxy network faults cleared")
	default:
		return fmt.Errorf("unknown chaos action %q", action)
	}

	e.refreshToxiproxy(ctx)
	return nil
}

// ApplyScenario loads a curated 1-click Game-Day scenario preset and starts it.
func (e *Engine) ApplyScenario(ctx context.Context, preset string) error {
	e.mu.RLock()
	if e.closed {
		e.mu.RUnlock()
		return fmt.Errorf("engine is closed")
	}
	if e.manifest == nil {
		e.mu.RUnlock()
		return fmt.Errorf("no lab manifest loaded — upload .lab-manifest.json in the UI or run start-lab.sh first")
	}
	if len(e.manifest.Teams) == 0 || len(e.manifest.Problems) == 0 {
		e.mu.RUnlock()
		return fmt.Errorf("manifest must include at least 1 team and 1 problem")
	}
	e.mu.RUnlock()

	cfg := DefaultLoadConfig()
	switch preset {
	case "quick_smoke":
		cfg.SubsPerMin = 30
		cfg.SpectatorCount = 30
		cfg.IdeRunsPerMin = 15
		cfg.PollIntervalSec = 10
		cfg.HiddenTabPct = 10
		cfg.AutoRamp.Enabled = false
	case "steady_regional":
		cfg.SubsPerMin = 100
		cfg.SpectatorCount = 150
		cfg.IdeRunsPerMin = 20
		cfg.PollIntervalSec = 10
		cfg.AutoRamp.Enabled = false
	case "kickoff_300":
		cfg.SubsPerMin = 180
		cfg.SpectatorCount = 300
		cfg.IdeRunsPerMin = 100
		cfg.PollIntervalSec = 10
		cfg.HiddenTabPct = 25
		cfg.FetchPDF = true
		cfg.AutoRamp.Enabled = false
	case "freeze_surge_300":
		cfg.SubsPerMin = 260
		cfg.SpectatorCount = 300
		cfg.IdeRunsPerMin = 60
		cfg.PollIntervalSec = 10
		cfg.HiddenTabPct = 15
		cfg.Mix = corpus.Mix{
			AC:       22,
			WA:       34,
			TLE:      18,
			MLE:      6,
			RTE:      8,
			CE:       6,
			GrayZone: 3,
			Killer:   3,
		}
		cfg.AutoRamp.Enabled = false
	case "ide_storm":
		cfg.SubsPerMin = 40
		cfg.SpectatorCount = 150
		cfg.IdeRunsPerMin = 240
		cfg.PollIntervalSec = 10
		cfg.AutoRamp.Enabled = false
	case "minute_zero_rush":
		cfg.SubsPerMin = 220
		cfg.SpectatorCount = 250
		cfg.IdeRunsPerMin = 30
		cfg.PollIntervalSec = 10
		cfg.FetchPDF = true
		cfg.AutoRamp.Enabled = false
	case "isp_blackout":
		cfg.SubsPerMin = 80
		cfg.SpectatorCount = 80
		cfg.IdeRunsPerMin = 10
		cfg.TargetRatioLanPct = 0
		if err := e.ApplyChaos(ctx, "cut_cloud_lan"); err != nil {
			return fmt.Errorf("ISP outage scenario requires Toxiproxy: %w", err)
		}
	case "rogue_worker_drill":
		cfg.SubsPerMin = 60
		cfg.SpectatorCount = 60
		cfg.IdeRunsPerMin = 0
		if err := e.StartZombie(ZombieModeStalledHeartbeat); err != nil {
			return fmt.Errorf("rogue worker scenario failed: %w", err)
		}
	case "push_to_break":
		cfg.SubsPerMin = 60
		cfg.SpectatorCount = 120
		cfg.IdeRunsPerMin = 15
		cfg.PollIntervalSec = 10
		cfg.AutoRamp.Enabled = true
		cfg.AutoRamp.StepSubsPerMin = 60
		cfg.AutoRamp.StepIntervalSec = 15
		cfg.AutoRamp.MaxSubsPerMin = 1200
	default:
		return fmt.Errorf("unknown scenario preset %q", preset)
	}

	e.lifecycleMu.Lock()
	e.UpdateConfig(cfg)
	e.mu.Lock()
	e.activeScenario = preset
	e.mu.Unlock()
	_, err := e.startLocked(cfg.FetchPDF)
	e.lifecycleMu.Unlock()
	if err != nil {
		return err
	}
	switch preset {
	case "minute_zero_rush", "kickoff_300":
		_, _ = e.TriggerBurst("minute_zero")
	case "freeze_surge_300":
		_, _ = e.TriggerBurst("freeze_panic")
	case "ide_storm":
		_, _ = e.TriggerBurst("ide_storm")
	}
	e.addEvent("info", fmt.Sprintf("Activated scenario preset: %s", preset))
	return nil
}

func (e *Engine) StartZombie(mode ZombieMode) error {
	e.mu.RLock()
	m := e.manifest
	e.mu.RUnlock()
	if m == nil {
		return fmt.Errorf("no manifest loaded")
	}
	tok := m.WorkerTokens.Zombie
	if tok == "" {
		tok = m.WorkerTokens.Official
	}
	if tok == "" {
		tok = m.WorkerTokens.Reference
	}
	if err := e.zombie.Start(context.Background(), m.TargetURL, tok, mode); err != nil {
		return err
	}
	e.addEvent("warn", fmt.Sprintf("Spawned Rogue Chaos Worker (%s)", mode))
	return nil
}

func (e *Engine) StopZombie() {
	e.zombie.Stop()
	e.addEvent("info", "Stopped Rogue Chaos Worker")
}

func (e *Engine) healthSamplerLoop(ctx context.Context) {
	defer e.bgWg.Done()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()

	e.sampleOnce(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.sampleOnce(ctx)
		}
	}
}

func (e *Engine) sampleOnce(ctx context.Context) {
	e.mu.RLock()
	m := e.manifest
	e.mu.RUnlock()

	if m != nil {
		// Run all probes concurrently so one downed sidecar never stalls the 2s telemetry cadence.
		var wg sync.WaitGroup
		wg.Add(1)
		go func() {
			defer wg.Done()
			e.pollArenaHealth(ctx, m.TargetURL)
		}()
		if m.LanURL != "" {
			wg.Add(1)
			go func() {
				defer wg.Done()
				e.pollSidecar(ctx, m.LanURL+"/api/health/icpc", func(st SidecarHealthStatus) {
					e.mu.Lock()
					e.lanHealth = st
					e.mu.Unlock()
				})
			}()
		}
		if m.CasProxyURL != "" {
			wg.Add(1)
			go func() {
				defer wg.Done()
				e.pollSidecar(ctx, m.CasProxyURL+"/healthz", func(st SidecarHealthStatus) {
					e.mu.Lock()
					e.casProxyHealth = st
					e.mu.Unlock()
				})
			}()
		}
		if m.ClusterSyncHealthURL != "" {
			wg.Add(1)
			go func() {
				defer wg.Done()
				e.pollSidecar(ctx, m.ClusterSyncHealthURL, func(st SidecarHealthStatus) {
					e.mu.Lock()
					e.clusterSyncHealth = st
					e.mu.Unlock()
				})
			}()
		}
		if m.LanURL != "" && m.ProjectorKey != "" {
			wg.Add(1)
			go func() {
				defer wg.Done()
				e.pollScoreboardParity(ctx, m)
			}()
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			e.refreshToxiproxy(ctx)
		}()
		wg.Wait()
	}

	now := time.Now()
	e.mu.Lock()
	dt := now.Sub(e.prevSampleAt).Seconds()
	if dt <= 0.1 {
		dt = 2.0
	}
	deltaSubs := e.submittedOK - e.prevSubmittedSample
	e.prevSubmittedSample = e.submittedOK
	e.prevSampleAt = now

	_, sP95, _ := e.submitLat.percentiles()
	_, vP95, vP99 := e.verdictLat.percentiles()
	pending := e.countPendingLocked()
	errPct := 0.0
	if e.submitAttempts > 0 {
		errPct = float64(e.submitServerErrors+e.submitNetworkErrors) * 100.0 / float64(e.submitAttempts)
	}
	e.series = append(e.series, MetricSample{
		At:               now.UTC(),
		SubsPerMinActual: (float64(deltaSubs) / dt) * 60.0,
		SubmitP95Ms:      sP95,
		VerdictP95Ms:     vP95,
		VerdictP99Ms:     vP99,
		PendingCount:     pending,
		SSEConnected:     int(e.sseConnected.Load()),
		ErrorRatePct:     errPct,
	})
	if len(e.series) > maxSeriesSamples {
		e.series = e.series[len(e.series)-maxSeriesSamples:]
	}
	shouldPush := e.running
	if shouldPush {
		urlStr, tok := e.resolveTelemetryTargetLocked()
		shouldPush = urlStr != "" && tok != ""
	}
	e.mu.Unlock()

	if shouldPush {
		e.pushTelemetryAsync(ctx)
	}
}

func (e *Engine) pollArenaHealth(ctx context.Context, targetURL string) {
	tctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	start := time.Now()
	req, err := http.NewRequestWithContext(tctx, http.MethodGet, targetURL+"/api/health/icpc", nil)
	if err != nil {
		return
	}
	resp, err := e.httpClient.Do(req)
	st := ArenaHealthStatus{
		LatencyMs: time.Since(start).Milliseconds(),
		CheckedAt: time.Now().UTC(),
	}
	if err != nil {
		st.Error = err.Error()
	} else {
		defer resp.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 128*1024))
		st.Reachable = resp.StatusCode >= 200 && resp.StatusCode < 300
		var parsed struct {
			Status    string `json:"status"`
			Resources *struct {
				RssMb float64 `json:"rssMb"`
			} `json:"resources"`
		}
		if json.Unmarshal(raw, &parsed) == nil {
			st.Status = parsed.Status
			if parsed.Resources != nil {
				st.RssMb = parsed.Resources.RssMb
			}
		}
		if st.Status == "" {
			st.Status = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		if !st.Reachable {
			st.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
	}
	e.mu.Lock()
	e.arenaHealth = st
	e.mu.Unlock()
}

func (e *Engine) pollSidecar(ctx context.Context, healthURL string, set func(SidecarHealthStatus)) {
	tctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	start := time.Now()
	st := SidecarHealthStatus{
		Configured: true,
		CheckedAt:  time.Now().UTC(),
	}
	req, err := http.NewRequestWithContext(tctx, http.MethodGet, healthURL, nil)
	if err != nil {
		st.Error = err.Error()
		set(st)
		return
	}
	resp, err := e.httpClient.Do(req)
	st.LatencyMs = time.Since(start).Milliseconds()
	if err != nil {
		st.Error = err.Error()
		set(st)
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 128*1024))
	st.Reachable = resp.StatusCode >= 200 && resp.StatusCode < 300
	var payload map[string]any
	if json.Unmarshal(raw, &payload) == nil {
		st.Payload = payload
	}
	if !st.Reachable {
		st.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
	}
	set(st)
}

type scoreboardRow struct {
	TeamID  string `json:"teamId"`
	Rank    int    `json:"rank"`
	Solved  int    `json:"solved"`
	Penalty int    `json:"penalty"`
}

func (e *Engine) fetchScoreboardRows(ctx context.Context, baseURL, slug, projectorKey string) ([]scoreboardRow, error) {
	tctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	u := fmt.Sprintf("%s/api/icpc/%s/scoreboard", baseURL, url.PathEscape(slug))
	req, err := http.NewRequestWithContext(tctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("x-projector-key", projectorKey)
	resp, err := e.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1*1024*1024))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Rows []scoreboardRow `json:"rows"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	return parsed.Rows, nil
}

func (e *Engine) pollScoreboardParity(ctx context.Context, m *Manifest) {
	ps := ParityStatus{
		Configured: true,
		CheckedAt:  time.Now().UTC(),
	}
	cloudRows, errCloud := e.fetchScoreboardRows(ctx, m.TargetURL, m.ContestSlug, m.ProjectorKey)
	lanRows, errLan := e.fetchScoreboardRows(ctx, m.LanURL, m.ContestSlug, m.ProjectorKey)
	if errCloud != nil || errLan != nil {
		if errCloud != nil {
			ps.Error = "cloud: " + errCloud.Error()
		} else {
			ps.Error = "lan: " + errLan.Error()
		}
		e.mu.Lock()
		e.parity = ps
		e.mu.Unlock()
		return
	}

	ps.CloudTeams = len(cloudRows)
	ps.LanTeams = len(lanRows)
	byTeam := make(map[string]scoreboardRow, len(cloudRows))
	for _, r := range cloudRows {
		byTeam[r.TeamID] = r
	}
	diffs := 0
	seen := make(map[string]bool, len(lanRows))
	for _, lr := range lanRows {
		seen[lr.TeamID] = true
		cr, ok := byTeam[lr.TeamID]
		if !ok || cr.Solved != lr.Solved || cr.Penalty != lr.Penalty || cr.Rank != lr.Rank {
			diffs++
		}
	}
	for id := range byTeam {
		if !seen[id] {
			diffs++
		}
	}
	ps.MismatchCount = diffs
	ps.Matched = diffs == 0
	e.mu.Lock()
	e.parity = ps
	e.mu.Unlock()
}

func (e *Engine) refreshToxiproxy(ctx context.Context) {
	e.mu.RLock()
	tc := e.toxi
	e.mu.RUnlock()
	if tc == nil || !tc.Configured() {
		return
	}
	tctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	proxies, err := tc.ListProxies(tctx)
	if err != nil {
		return
	}
	e.mu.Lock()
	e.toxiProxies = proxies
	e.mu.Unlock()
}

func (e *Engine) countPendingLocked() int {
	pending := 0
	for _, rec := range e.trackedSubs {
		if !rec.Resolved {
			pending++
		}
	}
	return pending
}

// Snapshot returns a complete thread-safe state view for the Web UI and report generators.
func (e *Engine) Snapshot() Snapshot {
	e.mu.RLock()

	sP50, sP95, sP99 := e.submitLat.percentiles()
	vP50, vP95, vP99 := e.verdictLat.percentiles()
	_, sbP95, _ := e.scoreboardLagLat.percentiles()
	_, stateP95, _ := e.stateLat.percentiles()
	_, boardP95, _ := e.scoreboardLat.percentiles()

	pending := e.countPendingLocked()
	errPct := 0.0
	if e.submitAttempts > 0 {
		errPct = float64(e.submitServerErrors+e.submitNetworkErrors) * 100.0 / float64(e.submitAttempts)
	}
	cacheHitPct := 0.0
	if e.pollConditional > 0 {
		cacheHitPct = float64(e.poll304) * 100.0 / float64(e.pollConditional)
		if cacheHitPct > 100.0 {
			cacheHitPct = 100.0
		}
	}
	lowChurnHitPct := 0.0
	if e.lowChurnPollCond > 0 {
		lowChurnHitPct = float64(e.lowChurnPoll304) * 100.0 / float64(e.lowChurnPollCond)
		if lowChurnHitPct > 100.0 {
			lowChurnHitPct = 100.0
		}
	}

	vc := make(map[string]int64, len(e.verdictCounts)+1)
	for k, v := range e.verdictCounts {
		vc[k] = v
	}
	if pending > 0 {
		vc["PENDING"] = int64(pending)
	}

	bridgeURL, bridgeTok := e.resolveTelemetryTargetLocked()
	bridgeConfigured := bridgeURL != "" && bridgeTok != ""
	var ms ManifestSummary
	if e.manifest != nil {
		ms = ManifestSummary{
			Loaded:               true,
			ContestID:            e.manifest.ContestID,
			ContestSlug:          e.manifest.ContestSlug,
			ContestTitle:         e.manifest.ContestTitle,
			TargetURL:            e.manifest.TargetURL,
			LanURL:               e.manifest.LanURL,
			ToxiproxyURL:         e.manifest.ToxiproxyURL,
			ToxiproxyLanHost:     e.manifest.ToxiproxyLanHost,
			CasProxyURL:          e.manifest.CasProxyURL,
			ClusterSyncHealthURL: e.manifest.ClusterSyncHealthURL,
			ProblemCount:         len(e.manifest.Problems),
			TeamCount:            len(e.manifest.Teams),
			HasWorkerTokens:      e.manifest.WorkerTokens.Official != "" || e.manifest.WorkerTokens.Reference != "",
			HasArenaControl:      strings.TrimSpace(e.manifest.LabControlToken) != "",
			HasTelemetryBridge:   bridgeConfigured,
		}
	}

	tb := e.telemetryBridge
	tb.Configured = bridgeConfigured

	var ctrlCopy *ArenaControlStatus
	if e.arenaControl != nil {
		cp := *e.arenaControl
		if e.arenaControl.ContestDayMode != nil {
			v := *e.arenaControl.ContestDayMode
			cp.ContestDayMode = &v
		}
		if e.arenaControl.ProtectionMode != nil {
			v := *e.arenaControl.ProtectionMode
			cp.ProtectionMode = &v
		}
		ctrlCopy = &cp
	}

	var bpCopy *BreakingPoint
	if e.breakingPoint != nil {
		cp := *e.breakingPoint
		bpCopy = &cp
	}

	var toxiCopy map[string]toxiproxy.ProxyState
	if len(e.toxiProxies) > 0 {
		toxiCopy = make(map[string]toxiproxy.ProxyState, len(e.toxiProxies))
		for k, v := range e.toxiProxies {
			toxiCopy[k] = v
		}
	}

	snap := Snapshot{
		Now:             time.Now().UTC(),
		Running:         e.running,
		StartedAt:       e.startedAt,
		ActiveScenario:  e.activeScenario,
		Config:          e.cfg,
		ManifestSummary: ms,
		Stats: Stats{
			SubmitAttempts:      e.submitAttempts,
			SubmittedOK:         e.submittedOK,
			SubmitRateLimited:   e.submitRateLimited,
			SubmitClientErrors:  e.submitClientErrors,
			SubmitServerErrors:  e.submitServerErrors,
			SubmitNetworkErrors: e.submitNetworkErrors,
			DedupVerified:       e.dedupVerified,
			VerdictsReceived:    e.verdictsReceived,
			VerdictsMatched:     e.verdictsMatched,
			VerdictsMismatched:  e.verdictsMismatched,
			PendingCount:        pending,
			SubmitP50Ms:         sP50,
			SubmitP95Ms:         sP95,
			SubmitP99Ms:         sP99,
			VerdictP50Ms:        vP50,
			VerdictP95Ms:        vP95,
			VerdictP99Ms:        vP99,
			ScoreboardDeltas:    e.scoreboardDeltas,
			ScoreboardLagP95Ms:  sbP95,
			SSEConnected:        int(e.sseConnected.Load()),
			SSEEvicted:          e.sseEvicted,
			SSEReconnects:       e.sseReconnects,
			IdeOK:               e.ideOK,
			IdeShed503:          e.ideShed503,
			IdeRateLimited429:   e.ideRateLimited429,
			IdeErrors:           e.ideErrors,
			PollRequests:        e.pollRequests,
			PollConditional:     e.pollConditional,
			Poll304:             e.poll304,
			PollErrors:          e.pollErrors,
			ReadPollErrors:      e.statePollErr + e.boardPollErr,
			LowChurnPollCond:    e.lowChurnPollCond,
			LowChurnPoll304:     e.lowChurnPoll304,
			LowChurnCacheHitPct: lowChurnHitPct,
			CacheHitRatioPct:    cacheHitPct,
			StateP95Ms:          stateP95,
			ScoreboardP95Ms:     boardP95,
			PdfRequests:         e.pdfRequests,
			PdfErrors:           e.pdfErrors,
			ErrorRatePct:        errPct,
			VerdictCounts:       vc,
		},
		Series:            append([]MetricSample(nil), e.series...),
		ArenaHealth:       e.arenaHealth,
		ArenaControl:      ctrlCopy,
		TelemetryBridge:   tb,
		LanHealth:         e.lanHealth,
		CasProxyHealth:    e.casProxyHealth,
		ClusterSyncHealth: e.clusterSyncHealth,
		Parity:            e.parity,
		Toxiproxy:         toxiCopy,
		BreakingPoint:     bpCopy,
		VerdictMismatches: append([]VerdictMismatch(nil), e.mismatches...),
		Events:            append([]EventLogEntry(nil), e.events...),
	}
	e.mu.RUnlock()

	snap.Zombie = e.zombie.Snapshot()
	snap.Invariants = ComputeInvariants(snap)
	return snap
}

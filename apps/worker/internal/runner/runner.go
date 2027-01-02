package runner

import (
	"container/list"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/checker"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/peercas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sandbox"
)

type ManifestGroupRef struct {
	Name     string `json:"name"`
	TreeHash string `json:"treeHash"`
}

type CheckerSpec struct {
	Kind       string `json:"kind"`
	Protocol   string `json:"protocol"`
	Name       string `json:"name"`
	Flags      string `json:"flags"`
	SourceHash string `json:"sourceHash"`
	Files      []struct {
		Path   string `json:"path"`
		Sha256 string `json:"sha256"`
	} `json:"files"`
}

type ProblemManifest struct {
	ProblemID     string             `json:"problemId"`
	TimeLimitMs   int                `json:"timeLimitMs"`
	MemoryLimitMb int                `json:"memoryLimitMb"`
	Checker       CheckerSpec        `json:"checker"`
	Groups        []ManifestGroupRef `json:"groups"`
}

type TestcaseLeaf struct {
	Ordinal  int    `json:"ordinal"`
	Name     string `json:"name"`
	InHash   string `json:"inHash"`
	InBytes  int64  `json:"inBytes"`
	AnsHash  string `json:"ansHash"`
	AnsBytes int64  `json:"ansBytes"`
}

type TestcaseGroupNode struct {
	Cases []TestcaseLeaf `json:"cases"`
}

type flattenedCase struct {
	Group   string
	Ordinal int
	Name    string
	InHash  string
	AnsHash string
	AnsSize int64
}

const maxCachedGroupNodes = 256

type groupCacheEntry struct {
	digest cas.Digest
	cases  []flattenedCase
}

// parsedGroupCache is a bounded O(1) LRU cache mapping immutable group treeHash digests
// to their decoded flattenedCase slices, eliminating per-submission JSON disk reads.
type parsedGroupCache struct {
	mu    sync.Mutex
	items map[cas.Digest]*list.Element
	lru   *list.List
	cap   int
}

func newParsedGroupCache(capacity int) *parsedGroupCache {
	return &parsedGroupCache{
		items: make(map[cas.Digest]*list.Element, 32),
		lru:   list.New(),
		cap:   capacity,
	}
}

func (c *parsedGroupCache) Get(d cas.Digest) ([]flattenedCase, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[d]
	if !ok {
		return nil, false
	}
	c.lru.MoveToFront(el)
	return el.Value.(*groupCacheEntry).cases, true
}

func (c *parsedGroupCache) Put(d cas.Digest, cases []flattenedCase) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[d]; ok {
		el.Value.(*groupCacheEntry).cases = cases
		c.lru.MoveToFront(el)
		return
	}
	if len(c.items) >= c.cap {
		if oldest := c.lru.Back(); oldest != nil {
			c.lru.Remove(oldest)
			delete(c.items, oldest.Value.(*groupCacheEntry).digest)
		}
	}
	c.items[d] = c.lru.PushFront(&groupCacheEntry{digest: d, cases: cases})
}

// ActivityEvent reports live slot lifecycle transitions to optional observers (such as Local Web UI).
type ActivityEvent struct {
	Phase        string // "start" | "stage" | "finish"
	JobID        string
	Kind         string
	ProblemLabel string
	Stage        string
	Verdict      string
	DurationMs   int64
	Error        string
}

// Runner executes claimed jobs (`submission`, `ide_run`, `shadow_testcase`) using
// local CAS, parsed-group cache, parallel compile+download, sandbox, custom/standard
// checkers, kill-rate ordering, background progress heartbeats, and disk result spooling.
type Runner struct {
	cli           *client.MultiArenaClient
	casStore      *cas.Store
	engine        *sandbox.Engine
	killTracker   *checker.KillRateTracker
	groupCache    *parsedGroupCache
	spool         *ResultSpool
	peerPool      *peercas.Pool
	cpuScaleMilli int
	slots         int
	slotSem       chan struct{}

	hookMu       sync.RWMutex
	activityHook func(ActivityEvent)
}

// SetSlotSem attaches the worker's slot semaphore so intra-submission fan-out
// acquires a real free slot instead of oversubscribing CPU cores.
func (r *Runner) SetSlotSem(sem chan struct{}) {
	if r != nil {
		r.slotSem = sem
	}
}

// SetPeerPool attaches an optional LAN P2P CAS peer pool tried before Arena/cas-proxy (#591).
func (r *Runner) SetPeerPool(pool *peercas.Pool) {
	if r != nil {
		r.peerPool = pool
	}
}

// SetActivityHook registers a callback notified on job start, stage heartbeat, and completion (#731).
func (r *Runner) SetActivityHook(fn func(ActivityEvent)) {
	if r == nil {
		return
	}
	r.hookMu.Lock()
	r.activityHook = fn
	r.hookMu.Unlock()
}

func (r *Runner) emitActivity(ev ActivityEvent) {
	if r == nil {
		return
	}
	r.hookMu.RLock()
	fn := r.activityHook
	r.hookMu.RUnlock()
	if fn != nil {
		fn(ev)
	}
}

func jobProblemLabel(job *client.ClaimedJob) string {
	if job == nil {
		return "Job"
	}
	if job.Kind == "ide_run" {
		return "IDE Run"
	}
	if job.Payload != nil {
		if letter, ok := job.Payload["problemLetter"].(string); ok && strings.TrimSpace(letter) != "" {
			return "Problem " + strings.TrimSpace(letter)
		}
	}
	if job.ProblemID != "" {
		short := job.ProblemID
		if len(short) > 8 {
			short = short[:8]
		}
		return "Problem " + short
	}
	return job.Kind
}

func New(cli *client.MultiArenaClient, store *cas.Store, eng *sandbox.Engine, cpuScaleMilli, slots int) *Runner {
	var spool *ResultSpool
	if store != nil && store.RootDir() != "" {
		if sp, err := OpenResultSpool(filepath.Join(store.RootDir(), "pending-results")); err == nil {
			spool = sp
		} else {
			log.Printf("[runner] warning: failed to open pending-results spool: %v", err)
		}
	}
	return &Runner{
		cli:           cli,
		casStore:      store,
		engine:        eng,
		killTracker:   checker.NewKillRateTracker(),
		groupCache:    newParsedGroupCache(maxCachedGroupNodes),
		spool:         spool,
		cpuScaleMilli: cpuScaleMilli,
		slots:         slots,
	}
}

// FlushSpool retries any previously spooled completed judge results persisted on local disk,
// deleting each entry once Arena confirms (200 OK) or fences it as stale (409 Conflict).
func (r *Runner) FlushSpool(ctx context.Context) int {
	if r == nil || r.spool == nil || r.cli == nil {
		return 0
	}
	pending := r.spool.ListPending()
	if len(pending) == 0 {
		return 0
	}
	flushed := 0
	consecutiveErrors := 0
	for _, req := range pending {
		if ctx.Err() != nil {
			break
		}
		sanitizeResultRequest(&req)
		postCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		status, err := r.cli.PostResult(postCtx, req)
		cancel()
		if err == nil {
			consecutiveErrors = 0
			r.spool.Delete(req.JobID, req.AttemptEpoch)
			flushed++
			log.Printf("[spool] flushed spooled result job=%s verdict=%s status=%s", req.JobID, req.Verdict, status)
			continue
		}
		if errors.Is(err, client.ErrStaleEpoch) || errors.Is(err, client.ErrPermanentReject) {
			consecutiveErrors = 0
			r.spool.Delete(req.JobID, req.AttemptEpoch)
			flushed++
			log.Printf("[spool] discarded non-retryable spooled result job=%s epoch=%d: %v", req.JobID, req.AttemptEpoch, err)
			continue
		}
		// Avoid head-of-line blocking newer spooled verdicts behind a single 500/403;
		// only abort the pass after 3 consecutive transient errors (Arena likely down).
		consecutiveErrors++
		log.Printf("[spool] transient error posting spooled result job=%s (%d/3): %v", req.JobID, consecutiveErrors, err)
		if consecutiveErrors >= 3 {
			break
		}
	}
	return flushed
}

// truncateUTF8 caps s to at most maxBytes without splitting a multi-byte UTF-8 rune.
func truncateUTF8(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	for maxBytes > 0 && !utf8.RuneStart(s[maxBytes]) {
		maxBytes--
	}
	return s[:maxBytes]
}

// sanitizeResultRequest enforces Arena's Zod payload limits in one place so a worker
// can never trigger a 400 ErrPermanentReject poison-pill loop.
func sanitizeResultRequest(req *client.ResultRequest) {
	if req == nil {
		return
	}
	req.ToolchainHash = truncateUTF8(req.ToolchainHash, 64)
	req.CompileOutput = truncateUTF8(req.CompileOutput, 20_000)
	req.InternalError = truncateUTF8(req.InternalError, 480)
	if len(req.Runs) > 256 {
		req.Runs = req.Runs[:256]
	}
	for i := range req.Runs {
		req.Runs[i].Name = truncateUTF8(req.Runs[i].Name, 64)
		req.Runs[i].CheckerMessage = truncateUTF8(req.Runs[i].CheckerMessage, 300)
	}
	if req.IdeResult != nil {
		req.IdeResult.Error = truncateUTF8(req.IdeResult.Error, 500)
		req.IdeResult.CompileOutput = truncateUTF8(req.IdeResult.CompileOutput, 20_000)
		if len(req.IdeResult.Runs) > 20 {
			req.IdeResult.Runs = req.IdeResult.Runs[:20]
		}
		for i := range req.IdeResult.Runs {
			req.IdeResult.Runs[i].Stdout = truncateUTF8(req.IdeResult.Runs[i].Stdout, 65_536)
			req.IdeResult.Runs[i].Stderr = truncateUTF8(req.IdeResult.Runs[i].Stderr, 16_384)
		}
	}
	if req.PreviewResult != nil {
		req.PreviewResult.CheckerMessage = truncateUTF8(req.PreviewResult.CheckerMessage, 300)
	}
}

// Execute runs a single claimed job with automatic progress-coupled heartbeats,
// hard-deadline capping, 409 lease cancellation, local disk spooling, and jittered PostResult retries.
func (r *Runner) Execute(parentCtx context.Context, job *client.ClaimedJob) {
	execStart := time.Now()
	probLabel := jobProblemLabel(job)
	r.emitActivity(ActivityEvent{
		Phase:        "start",
		JobID:        job.JobID,
		Kind:         job.Kind,
		ProblemLabel: probLabel,
		Stage:        "downloading",
	})
	var finishVerdict, finishErr string
	defer func() {
		r.emitActivity(ActivityEvent{
			Phase:        "finish",
			JobID:        job.JobID,
			Kind:         job.Kind,
			ProblemLabel: probLabel,
			Verdict:      finishVerdict,
			DurationMs:   time.Since(execStart).Milliseconds(),
			Error:        finishErr,
		})
	}()

	// Clamp HardDeadlineAt into [15s, 3m] so lab PC RTC clock skew (e.g. Windows UTC+3 dual-boot)
	// neither immediately aborts valid jobs as JUDGE_ERROR (rem <= 0 falls back to 3m) nor disables the 3m cap.
	const (
		minHardTimeout = 15 * time.Second
		maxHardTimeout = 3 * time.Minute
	)
	hardTimeout := maxHardTimeout
	if dl, err := time.Parse(time.RFC3339, job.HardDeadlineAt); err == nil {
		rem := time.Until(dl)
		if rem > 0 && rem <= maxHardTimeout {
			if rem < minHardTimeout {
				hardTimeout = minHardTimeout
			} else {
				hardTimeout = rem
			}
		}
	}
	jobCtx, cancel := context.WithTimeout(parentCtx, hardTimeout)
	defer cancel()

	var stageVal atomic.Value
	stageVal.Store("downloading")
	var progressIdx atomic.Int32
	var totalCases atomic.Int32

	// Background progress-coupled heartbeat loop (every 3s; cancels jobCtx immediately on 409).
	hbDone := make(chan struct{})
	go func() {
		defer close(hbDone)
		ticker := time.NewTicker(3 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-jobCtx.Done():
				return
			case <-ticker.C:
				stage, _ := stageVal.Load().(string)
				r.emitActivity(ActivityEvent{
					Phase:        "stage",
					JobID:        job.JobID,
					Kind:         job.Kind,
					ProblemLabel: probLabel,
					Stage:        stage,
				})
				err := r.cli.Heartbeat(jobCtx, client.HeartbeatRequest{
					JobID:         job.JobID,
					AttemptEpoch:  job.AttemptEpoch,
					Stage:         stage,
					ProgressIndex: int(progressIdx.Load()),
					TotalCases:    int(totalCases.Load()),
				})
				if errors.Is(err, client.ErrStaleEpoch) {
					log.Printf("[job %s] lease revoked (409), canceling local execution", job.JobID)
					cancel()
					return
				}
			}
		}
	}()

	var resReq client.ResultRequest
	switch job.Kind {
	case "ide_run":
		resReq = r.runIdeJob(jobCtx, job, &stageVal, &progressIdx, &totalCases)
	case "shadow_testcase":
		resReq = r.runShadowTestcaseJob(jobCtx, job, &stageVal)
	default:
		resReq = r.runSubmissionJob(jobCtx, job, &stageVal, &progressIdx, &totalCases)
	}

	cancel()
	<-hbDone

	finishVerdict = resReq.Verdict
	if finishVerdict == "" && resReq.IdeResult != nil {
		if resReq.IdeResult.CompileError {
			finishVerdict = "CE"
		} else {
			finishVerdict = "OK"
		}
	}
	finishErr = resReq.InternalError

	if parentCtx.Err() != nil && resReq.InternalError != "" {
		return
	}

	sanitizeResultRequest(&resReq)

	// Mark in-flight BEFORE saving so background FlushSpool never races Execute's active upload loop.
	if r.spool != nil {
		r.spool.MarkInFlight(resReq.JobID, resReq.AttemptEpoch)
		defer r.spool.UnmarkInFlight(resReq.JobID, resReq.AttemptEpoch)
		if err := r.spool.Save(resReq); err != nil {
			log.Printf("[job %s] warning: failed to spool result locally: %v", job.JobID, err)
		}
	}

	// Retry PostResult up to 3 times with jitter on transient network/5xx errors (never retry 409 or permanent 4xx).
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		postCtx, postCancel := context.WithTimeout(context.Background(), 10*time.Second)
		status, err := r.cli.PostResult(postCtx, resReq)
		postCancel()
		if err == nil {
			if r.spool != nil {
				r.spool.Delete(resReq.JobID, resReq.AttemptEpoch)
			}
			log.Printf("[job %s] kind=%s verdict=%s status=%s", job.JobID, job.Kind, resReq.Verdict, status)
			return
		}
		if errors.Is(err, client.ErrStaleEpoch) || errors.Is(err, client.ErrPermanentReject) {
			if r.spool != nil {
				r.spool.Delete(resReq.JobID, resReq.AttemptEpoch)
			}
			log.Printf("[job %s] result discarded (%v)", job.JobID, err)
			return
		}
		lastErr = err
		if attempt < 2 {
			time.Sleep(JitterDuration(time.Duration(attempt+1)*500*time.Millisecond, 0.30))
		}
	}
	log.Printf("[job %s] failed posting result after retries (kept in local disk spool for retry): %v", job.JobID, lastErr)
}

func isCustomCheckerSpec(spec CheckerSpec) bool {
	kind := strings.ToLower(strings.TrimSpace(spec.Kind))
	return kind == "custom" || (len(spec.Files) > 0 && kind != "default" && kind != "standard")
}

func resolveStandardCheckerKind(spec CheckerSpec) string {
	if spec.Name != "" {
		return spec.Name
	}
	// Honor common DOMjudge/Kattis validator_flags (e.g. "float_tolerance 1e-6").
	flags := strings.ToLower(spec.Flags)
	if strings.Contains(flags, "1e-9") {
		return "rcmp9"
	}
	if strings.Contains(flags, "1e-6") {
		return "rcmp6"
	}
	if strings.Contains(flags, "1e-4") {
		return "rcmp4"
	}
	return "wcmp"
}

func (r *Runner) buildCustomChecker(ctx context.Context, contestID string, spec CheckerSpec) (*sandbox.CompiledChecker, error) {
	if len(spec.Files) == 0 {
		return nil, errors.New("custom checker manifest contains no validator files")
	}
	hashes := make([]string, 0, len(spec.Files))
	for _, f := range spec.Files {
		hashes = append(hashes, f.Sha256)
	}
	if err := r.fetchMissing(ctx, contestID, hashes); err != nil {
		return nil, fmt.Errorf("fetch custom checker files: %w", err)
	}
	files := make([]sandbox.CheckerFile, 0, len(spec.Files))
	for _, f := range spec.Files {
		data, err := r.casStore.Get(f.Sha256)
		if err != nil {
			// Self-heal once if a file disappeared externally between Has and Get.
			if err := r.fetchMissing(ctx, contestID, []string{f.Sha256}); err != nil {
				return nil, fmt.Errorf("refetch custom checker file %s: %w", f.Path, err)
			}
			data, err = r.casStore.Get(f.Sha256)
			if err != nil {
				return nil, fmt.Errorf("read custom checker file %s: %w", f.Path, err)
			}
		}
		files = append(files, sandbox.CheckerFile{
			Path:   f.Path,
			Sha256: f.Sha256,
			Bytes:  data,
		})
	}
	return r.engine.CompileCustomChecker(ctx, sandbox.CustomCheckerSpec{
		Protocol: spec.Protocol,
		Flags:    spec.Flags,
		Files:    files,
	})
}

type casSyncStage struct {
	samplesReady chan struct{}
	secretsReady chan struct{}
	done         chan struct{}

	samples   []flattenedCase
	secrets   []flattenedCase
	sampleErr error
	secretErr error
}

// startCasSyncAsync performs single-RTT cold manifest sync via /api/cas/manifest-pack when cold,
// then ensures sample blobs are available first so sample execution can start while secret blobs
// finish syncing in the background (overlapping network I/O with compilation and sample runs).
func (r *Runner) startCasSyncAsync(
	dlCtx context.Context,
	contestID string,
	manifestHash string,
	manifest *ProblemManifest,
) *casSyncStage {
	st := &casSyncStage{
		samplesReady: make(chan struct{}),
		secretsReady: make(chan struct{}),
		done:         make(chan struct{}),
	}

	go func() {
		defer close(st.done)
		samplesClosed := false
		closeSamples := func() {
			if !samplesClosed {
				samplesClosed = true
				close(st.samplesReady)
			}
		}
		defer closeSamples()
		defer close(st.secretsReady)

		groupHashes := make([]string, 0, len(manifest.Groups))
		for _, g := range manifest.Groups {
			groupHashes = append(groupHashes, g.TreeHash)
		}
		checkerHashes := make([]string, 0, len(manifest.Checker.Files))
		if isCustomCheckerSpec(manifest.Checker) {
			for _, f := range manifest.Checker.Files {
				checkerHashes = append(checkerHashes, f.Sha256)
			}
		}

		// Cold fast-path: try LAN P2P peers first (#591), then attempt a single-RTT streaming manifest-pack pull
		// from Arena/cas-proxy (which delivers manifest -> checker -> sample -> secret in one round-trip).
		metaMissing := r.casStore.Missing(append(append([]string(nil), groupHashes...), checkerHashes...))
		if len(metaMissing) > 0 && r.peerPool != nil {
			_, metaMissing = r.peerPool.FetchMissing(dlCtx, r.casStore, metaMissing)
		}
		if len(metaMissing) > 0 && cas.ValidHash(manifestHash) && r.cli != nil {
			// Best-effort 1-RTT cold packfile fetch; if unavailable (e.g. 403/404 on legacy Arena), fall through to fetchMissing.
			_, _, _, _ = r.cli.StreamManifestPack(dlCtx, contestID, manifestHash, "", r.casStore.UnpackBatchReader)
		}

		if err := r.fetchMissing(dlCtx, contestID, groupHashes); err != nil {
			st.sampleErr = err
			st.secretErr = err
			return
		}
		if len(checkerHashes) > 0 {
			if err := r.fetchMissing(dlCtx, contestID, checkerHashes); err != nil {
				st.sampleErr = err
				st.secretErr = err
				return
			}
		}

		var sampleCases []flattenedCase
		var secretCases []flattenedCase
		var sampleLeafHashes []string
		var secretLeafHashes []string

		for _, g := range manifest.Groups {
			cases, err := r.loadGroupCases(dlCtx, contestID, g)
			if err != nil {
				st.sampleErr = err
				st.secretErr = err
				return
			}
			if strings.EqualFold(g.Name, "sample") {
				sampleCases = append(sampleCases, cases...)
				for _, tc := range cases {
					sampleLeafHashes = append(sampleLeafHashes, tc.InHash, tc.AnsHash)
				}
			} else {
				secretCases = append(secretCases, cases...)
				for _, tc := range cases {
					secretLeafHashes = append(secretLeafHashes, tc.InHash, tc.AnsHash)
				}
			}
		}

		// Ensure sample blobs are ready first so judging can fail-fast on samples while secrets download.
		if err := r.fetchMissing(dlCtx, contestID, sampleLeafHashes); err != nil {
			st.sampleErr = err
			st.secretErr = err
			return
		}
		st.samples = sampleCases
		st.secrets = secretCases
		closeSamples()

		if err := r.fetchMissing(dlCtx, contestID, secretLeafHashes); err != nil {
			st.secretErr = err
			return
		}
	}()

	return st
}

func (r *Runner) loadGroupCases(ctx context.Context, contestID string, g ManifestGroupRef) ([]flattenedCase, error) {
	if d, ok := cas.ParseDigest(g.TreeHash); ok {
		if cached, hit := r.groupCache.Get(d); hit {
			return cached, nil
		}
		raw, err := r.casStore.Get(g.TreeHash)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				if fErr := r.fetchMissing(ctx, contestID, []string{g.TreeHash}); fErr == nil {
					raw, err = r.casStore.Get(g.TreeHash)
				}
			}
			if err != nil {
				return nil, fmt.Errorf("read group %s: %w", g.Name, err)
			}
		}
		var node TestcaseGroupNode
		if err := json.Unmarshal(raw, &node); err != nil {
			return nil, fmt.Errorf("decode group %s: %w", g.Name, err)
		}
		cases := make([]flattenedCase, 0, len(node.Cases))
		for _, tc := range node.Cases {
			cases = append(cases, flattenedCase{
				Group:   g.Name,
				Ordinal: tc.Ordinal,
				Name:    tc.Name,
				InHash:  tc.InHash,
				AnsHash: tc.AnsHash,
				AnsSize: tc.AnsBytes,
			})
		}
		r.groupCache.Put(d, cases)
		return cases, nil
	}
	return nil, fmt.Errorf("invalid group treeHash %q for group %s", g.TreeHash, g.Name)
}

func (r *Runner) runSubmissionJob(
	ctx context.Context,
	job *client.ClaimedJob,
	stageVal *atomic.Value,
	progressIdx *atomic.Int32,
	totalCases *atomic.Int32,
) client.ResultRequest {
	baseReq := client.ResultRequest{
		JobID:         job.JobID,
		AttemptEpoch:  job.AttemptEpoch,
		ToolchainHash: r.engine.ToolchainHash(),
	}

	lang := strField(job.Payload, "language")
	manifestHash := strField(job.Payload, "manifestSha256")
	manifest, err := r.loadManifest(job)
	if err != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "manifest parse failed: " + err.Error()
		return baseReq
	}

	customMode := isCustomCheckerSpec(manifest.Checker)
	checkerKind := ""
	if !customMode {
		checkerKind = resolveStandardCheckerKind(manifest.Checker)
	}

	timeLimitMs := manifest.TimeLimitMs
	if timeLimitMs <= 0 {
		timeLimitMs = intField(job.Payload, "timeLimitMs", 2000)
	}
	memLimitMb := manifest.MemoryLimitMb
	if memLimitMb <= 0 {
		memLimitMb = intField(job.Payload, "memoryLimitMb", 256)
	}

	// Stage 1+2 overlapped: run CAS sync (1-RTT cold pack + sample-first) and contestant compilation
	// concurrently so cold downloads hide behind compilation and CE cancels downloads immediately.
	dlCtx, dlCancel := context.WithCancel(ctx)
	casSync := r.startCasSyncAsync(dlCtx, job.ContestID, manifestHash, manifest)
	defer func() {
		dlCancel()
		<-casSync.done
	}()

	stageVal.Store("compiling")
	art, err := r.engine.Compile(ctx, lang, job.SourceCode)
	if err != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "compile failed: " + err.Error()
		return baseReq
	}
	baseReq.CompileOutput = art.CompileOutput
	if art.CompileError {
		baseReq.Verdict = "CE"
		return baseReq
	}

	// Wait for sample blobs + custom checker files to be ready.
	stageVal.Store("downloading")
	<-casSync.samplesReady
	if casSync.sampleErr != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "cas sync failed: " + casSync.sampleErr.Error()
		return baseReq
	}

	var customChecker *sandbox.CompiledChecker
	if customMode {
		stageVal.Store("compiling")
		chk, cErr := r.buildCustomChecker(ctx, job.ContestID, manifest.Checker)
		if cErr != nil {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = "custom checker build failed: " + cErr.Error()
			return baseReq
		}
		if chk.CompileError {
			msg := strings.TrimSpace(chk.CompileOutput)
			if len(msg) > 320 {
				msg = msg[:320]
			}
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = "custom checker failed to compile: " + msg
			return baseReq
		}
		customChecker = chk
	}

	totalCount := len(casSync.samples) + len(casSync.secrets)
	totalCases.Store(int32(totalCount))
	if totalCount == 0 {
		<-casSync.secretsReady
		if casSync.secretErr == nil && manifestHash != "" {
			r.casStore.MarkWarmManifest(manifestHash)
		}
		baseReq.Verdict = "AC"
		return baseReq
	}

	canonicalOrder := boolField(job.Payload, "canonicalCaseOrder")
	samples := r.orderCasesForFailFast(manifest.ProblemID, casSync.samples, true)

	var allRuns []client.RunCaseResult
	maxCpu := 0
	maxMem := 0

	// Execute samples immediately (secrets may still be finishing download in the background).
	if len(samples) > 0 {
		stageVal.Store("running")
		sRuns, sVerdict, sCpu, sMem, sErr := r.executeCases(
			ctx,
			manifest.ProblemID,
			checkerKind,
			customChecker,
			art,
			samples,
			timeLimitMs,
			memLimitMb,
			1,
			progressIdx,
		)
		if sErr != nil {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = sErr.Error()
			return baseReq
		}
		allRuns = append(allRuns, sRuns...)
		if sCpu > maxCpu {
			maxCpu = sCpu
		}
		if sMem > maxMem {
			maxMem = sMem
		}
		if sVerdict != "AC" {
			baseReq.Verdict = sVerdict
			baseReq.RawCPUMs = maxCpu
			baseReq.MaxMemoryKb = maxMem
			baseReq.Runs = allRuns
			return baseReq
		}
	}

	// Wait for secret blobs to finish downloading.
	stageVal.Store("downloading")
	<-casSync.secretsReady
	if casSync.secretErr != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "cas sync failed: " + casSync.secretErr.Error()
		return baseReq
	}
	if manifestHash != "" {
		r.casStore.MarkWarmManifest(manifestHash)
	}

	if len(casSync.secrets) == 0 {
		baseReq.Verdict = "AC"
		baseReq.RawCPUMs = maxCpu
		baseReq.MaxMemoryKb = maxMem
		baseReq.Runs = allRuns
		return baseReq
	}

	secrets := r.orderCasesForFailFast(manifest.ProblemID, casSync.secrets, canonicalOrder)
	stageVal.Store("running")

	// Adaptive intra-submission fan-out on secret cases only when queue depth is 0, not canonical-order,
	// never on `reference` pool tie-breakers, and only if a real spare slot can be acquired from slotSem.
	fanOut := 1
	acquiredExtraSlot := false
	if !canonicalOrder && job.RequiredPool != "reference" && job.QueuedDepth == 0 && r.slots >= 2 && len(secrets) >= 4 {
		if r.slotSem != nil {
			select {
			case r.slotSem <- struct{}{}:
				fanOut = 2
				acquiredExtraSlot = true
			default:
			}
		} else {
			fanOut = 2
		}
	}
	if acquiredExtraSlot {
		defer func() { <-r.slotSem }()
	}

	runs, finalVerdict, secCpu, secMem, runErr := r.executeCases(
		ctx,
		manifest.ProblemID,
		checkerKind,
		customChecker,
		art,
		secrets,
		timeLimitMs,
		memLimitMb,
		fanOut,
		progressIdx,
	)
	if runErr != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = runErr.Error()
		return baseReq
	}
	allRuns = append(allRuns, runs...)
	if secCpu > maxCpu {
		maxCpu = secCpu
	}
	if secMem > maxMem {
		maxMem = secMem
	}

	baseReq.Verdict = finalVerdict
	baseReq.RawCPUMs = maxCpu
	baseReq.MaxMemoryKb = maxMem
	baseReq.Runs = allRuns
	return baseReq
}

func (r *Runner) executeCases(
	ctx context.Context,
	problemID, checkerKind string,
	customChecker *sandbox.CompiledChecker,
	art *sandbox.CompiledArtifact,
	ordered []flattenedCase,
	timeLimitMs, memLimitMb, fanOut int,
	progressIdx *atomic.Int32,
) ([]client.RunCaseResult, string, int, int, error) {
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	if fanOut <= 1 {
		var runs []client.RunCaseResult
		maxCpu := 0
		maxMem := 0
		for _, tc := range ordered {
			if runCtx.Err() != nil {
				return runs, "JUDGE_ERROR", maxCpu, maxMem, runCtx.Err()
			}
			cRes, err := r.runOneCase(runCtx, art, tc, checkerKind, customChecker, timeLimitMs, memLimitMb)
			if err != nil {
				return runs, "JUDGE_ERROR", maxCpu, maxMem, err
			}
			runs = append(runs, cRes)
			progressIdx.Add(1)
			if cRes.CPUMs > maxCpu {
				maxCpu = cRes.CPUMs
			}
			if cRes.MemoryKb > maxMem {
				maxMem = cRes.MemoryKb
			}
			if cRes.Verdict == "JUDGE_ERROR" {
				return runs, "JUDGE_ERROR", maxCpu, maxMem, errors.New(cRes.CheckerMessage)
			}
			r.killTracker.RecordOutcome(problemID, tc.Name, cRes.Verdict != "AC", cRes.CPUMs)
			if cRes.Verdict != "AC" {
				return runs, cRes.Verdict, maxCpu, maxMem, nil
			}
		}
		return runs, "AC", maxCpu, maxMem, nil
	}

	// Parallel fan-out with fail-fast cancellation on first non-AC case.
	tasks := make(chan int, len(ordered))
	for i := range ordered {
		tasks <- i
	}
	close(tasks)

	results := make([]*client.RunCaseResult, len(ordered))
	var firstErr error
	var failFastTriggered atomic.Bool
	var mu sync.Mutex
	var wg sync.WaitGroup

	for w := 0; w < fanOut; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range tasks {
				if runCtx.Err() != nil {
					return
				}
				tc := ordered[idx]
				cRes, err := r.runOneCase(runCtx, art, tc, checkerKind, customChecker, timeLimitMs, memLimitMb)
				if err != nil {
					// Ignore self-initiated fail-fast cancellation from a sibling goroutine!
					if errors.Is(err, context.Canceled) && ctx.Err() == nil && failFastTriggered.Load() {
						return
					}
					mu.Lock()
					if firstErr == nil {
						firstErr = err
					}
					mu.Unlock()
					cancel()
					return
				}
				if cRes.Verdict == "JUDGE_ERROR" {
					mu.Lock()
					if firstErr == nil {
						msg := cRes.CheckerMessage
						if msg == "" {
							msg = "custom checker judge error"
						}
						firstErr = errors.New(msg)
					}
					mu.Unlock()
					cancel()
					return
				}
				mu.Lock()
				results[idx] = &cRes
				mu.Unlock()
				progressIdx.Add(1)
				r.killTracker.RecordOutcome(problemID, tc.Name, cRes.Verdict != "AC", cRes.CPUMs)
				if cRes.Verdict != "AC" {
					failFastTriggered.Store(true)
					cancel()
					return
				}
			}
		}()
	}
	wg.Wait()

	// Never swallow a genuine infrastructure error even if a sibling goroutine concurrently triggered fail-fast.
	if firstErr != nil {
		return nil, "JUDGE_ERROR", 0, 0, firstErr
	}
	// Never return a partial/false AC when the parent job context was canceled or hit hard deadline.
	if ctx.Err() != nil && !failFastTriggered.Load() {
		return nil, "JUDGE_ERROR", 0, 0, ctx.Err()
	}

	var runs []client.RunCaseResult
	finalVerdict := "AC"
	maxCpu := 0
	maxMem := 0
	for _, item := range results {
		if item == nil {
			continue
		}
		runs = append(runs, *item)
		if item.CPUMs > maxCpu {
			maxCpu = item.CPUMs
		}
		if item.MemoryKb > maxMem {
			maxMem = item.MemoryKb
		}
		if finalVerdict == "AC" && item.Verdict != "AC" {
			finalVerdict = item.Verdict
		}
	}
	if finalVerdict == "AC" && len(runs) != len(ordered) {
		return nil, "JUDGE_ERROR", 0, 0, errors.New("incomplete parallel testcase execution")
	}
	return runs, finalVerdict, maxCpu, maxMem, nil
}

func (r *Runner) runOneCase(
	ctx context.Context,
	art *sandbox.CompiledArtifact,
	tc flattenedCase,
	checkerKind string,
	customChecker *sandbox.CompiledChecker,
	timeLimitMs, memLimitMb int,
) (client.RunCaseResult, error) {
	inPath, err := r.casStore.ObjectPath(tc.InHash)
	if err != nil {
		return client.RunCaseResult{}, err
	}
	r.casStore.Touch(tc.InHash)
	ansPath, err := r.casStore.ObjectPath(tc.AnsHash)
	if err != nil {
		return client.RunCaseResult{}, err
	}
	r.casStore.Touch(tc.AnsHash)

	// Stage contestant stdout in a private host-side temp file (never inside /box) so even
	// 50 MiB outputs stream through 64 KiB buffers with < 2 MiB heap instead of full-RAM strings.
	outTmp, err := os.CreateTemp(r.casStore.TmpDir(), "pxl-out-*")
	if err != nil {
		return client.RunCaseResult{}, fmt.Errorf("create stdout staging file: %w", err)
	}
	outPath := outTmp.Name()
	_ = outTmp.Close()
	defer os.Remove(outPath)

	// Bound OLE cap between 1 MiB and 64 MiB (2x expected answer + 64 KiB headroom).
	ansSize := tc.AnsSize
	if ansSize <= 0 {
		if sz, ok := r.casStore.Size(tc.AnsHash); ok {
			ansSize = sz
		} else if st, sErr := os.Stat(ansPath); sErr == nil {
			ansSize = st.Size()
		}
	}
	const minOutCap int64 = 1 * 1024 * 1024
	outCap := ansSize*2 + 64*1024
	if outCap < minOutCap {
		outCap = minOutCap
	}
	if outCap > sandbox.DefaultOutputCapBytes {
		outCap = sandbox.DefaultOutputCapBytes
	}

	runRes, err := r.engine.Run(ctx, sandbox.RunSpec{
		Artifact:       art,
		StdinPath:      inPath,
		StdoutPath:     outPath,
		TimeLimitMs:    timeLimitMs,
		MemoryLimitMb:  memLimitMb,
		OutputCapBytes: outCap,
		CPUScaleMilli:  r.cpuScaleMilli,
	})
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			r.casStore.Invalidate(tc.InHash)
		}
		return client.RunCaseResult{}, err
	}

	caseRes := client.RunCaseResult{
		Ordinal:  tc.Ordinal,
		Name:     tc.Name,
		CPUMs:    runRes.CPUMs,
		WallMs:   runRes.WallMs,
		MemoryKb: runRes.MemoryKb,
	}

	if runRes.Verdict != "OK" {
		caseRes.Verdict = runRes.Verdict
		return caseRes, nil
	}

	if customChecker != nil {
		chkRes, chkErr := r.engine.RunCustomChecker(ctx, customChecker, inPath, outPath, ansPath)
		if chkErr != nil {
			if errors.Is(chkErr, os.ErrNotExist) {
				r.casStore.Invalidate(tc.InHash)
				r.casStore.Invalidate(tc.AnsHash)
			}
			return client.RunCaseResult{}, fmt.Errorf("custom checker run failed: %w", chkErr)
		}
		caseRes.Verdict = chkRes.Verdict
		caseRes.CheckerMessage = chkRes.Message
		return caseRes, nil
	}

	ansFile, err := os.Open(ansPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			r.casStore.Invalidate(tc.AnsHash)
		}
		return client.RunCaseResult{}, fmt.Errorf("open expected answer: %w", err)
	}
	defer ansFile.Close()

	outFile, err := os.Open(outPath)
	if err != nil {
		return client.RunCaseResult{}, fmt.Errorf("open contestant output: %w", err)
	}
	defer outFile.Close()

	chk := checker.CheckStandardReader(checkerKind, ansFile, outFile)
	if chk.OK {
		caseRes.Verdict = "AC"
	} else {
		caseRes.Verdict = "WA"
	}
	caseRes.CheckerMessage = chk.Message
	return caseRes, nil
}

func (r *Runner) runIdeJob(
	ctx context.Context,
	job *client.ClaimedJob,
	stageVal *atomic.Value,
	progressIdx *atomic.Int32,
	totalCases *atomic.Int32,
) client.ResultRequest {
	baseReq := client.ResultRequest{
		JobID:         job.JobID,
		AttemptEpoch:  job.AttemptEpoch,
		ToolchainHash: r.engine.ToolchainHash(),
	}

	lang := strField(job.Payload, "language")
	code := strField(job.Payload, "code")
	timeLimitMs := intField(job.Payload, "timeLimitMs", 3000)
	memLimitMb := intField(job.Payload, "memoryLimitMb", 256)

	var inputs []struct {
		Input    string `json:"input"`
		Expected string `json:"expected,omitempty"`
	}
	if rawInputs, ok := job.Payload["inputs"]; ok {
		b, _ := json.Marshal(rawInputs)
		_ = json.Unmarshal(b, &inputs)
	}
	totalCases.Store(int32(len(inputs)))

	stageVal.Store("compiling")
	art, err := r.engine.Compile(ctx, lang, code)
	if err != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.IdeResult = &client.IdeJobResult{
			Runs:  []client.IdeRunItem{},
			Error: "Compilation failed to start: " + err.Error(),
		}
		return baseReq
	}
	if art.CompileError {
		baseReq.Verdict = "CE"
		baseReq.CompileOutput = art.CompileOutput
		baseReq.IdeResult = &client.IdeJobResult{
			CompileOutput: art.CompileOutput,
			CompileError:  true,
			Runs:          []client.IdeRunItem{},
		}
		return baseReq
	}

	stageVal.Store("running")
	items := make([]client.IdeRunItem, 0, len(inputs))
	for i, t := range inputs {
		runRes, err := r.engine.Run(ctx, sandbox.RunSpec{
			Artifact:       art,
			StdinBytes:     []byte(t.Input),
			TimeLimitMs:    timeLimitMs,
			MemoryLimitMb:  memLimitMb,
			OutputCapBytes: 128 * 1024,
			CPUScaleMilli:  r.cpuScaleMilli,
		})
		if err != nil {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.IdeResult = &client.IdeJobResult{
				Runs:  []client.IdeRunItem{},
				Error: err.Error(),
			}
			return baseReq
		}
		verdict := "ok"
		switch runRes.Verdict {
		case "TLE":
			verdict = "time-limit"
		case "RTE", "MLE", "OLE":
			verdict = "runtime-error"
		}
		items = append(items, client.IdeRunItem{
			Stdout:    runRes.Stdout,
			Stderr:    runRes.Stderr,
			ExitCode:  runRes.ExitCode,
			Ms:        runRes.WallMs,
			Verdict:   verdict,
			Truncated: runRes.Truncated,
		})
		progressIdx.Store(int32(i + 1))
	}

	baseReq.Verdict = "OK"
	baseReq.IdeResult = &client.IdeJobResult{
		CompileOutput: art.CompileOutput,
		CompileError:  false,
		Runs:          items,
	}
	return baseReq
}

func (r *Runner) runShadowTestcaseJob(
	ctx context.Context,
	job *client.ClaimedJob,
	stageVal *atomic.Value,
) client.ResultRequest {
	baseReq := client.ResultRequest{
		JobID:         job.JobID,
		AttemptEpoch:  job.AttemptEpoch,
		ToolchainHash: r.engine.ToolchainHash(),
	}

	inHash := strField(job.Payload, "inSha256")
	ansHash := strField(job.Payload, "ansSha256")
	lang := strField(job.Payload, "language")
	checkerKind := strField(job.Payload, "checkerKind")
	timeLimitMs := intField(job.Payload, "timeLimitMs", 2000)
	memLimitMb := intField(job.Payload, "memoryLimitMb", 256)
	source := job.SourceCode
	if source == "" {
		source = strField(job.Payload, "sourceCode")
	}

	if !cas.ValidHash(inHash) || !cas.ValidHash(ansHash) {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "invalid preview testcase sha256 hash"
		return baseReq
	}

	var customSpec *CheckerSpec
	if job.ManifestJSON != nil {
		if manifest, mErr := r.loadManifest(job); mErr == nil && isCustomCheckerSpec(manifest.Checker) {
			specCopy := manifest.Checker
			customSpec = &specCopy
		}
	}

	// Overlap preview blob fetch with contestant code compilation.
	dlCtx, dlCancel := context.WithCancel(ctx)
	dlErrCh := make(chan error, 1)
	go func() {
		hashes := []string{inHash, ansHash}
		if customSpec != nil {
			for _, f := range customSpec.Files {
				hashes = append(hashes, f.Sha256)
			}
		}
		dlErrCh <- r.fetchMissing(dlCtx, job.ContestID, hashes)
	}()
	defer func() {
		dlCancel()
		if dlErrCh != nil {
			<-dlErrCh
		}
	}()

	stageVal.Store("compiling")
	art, err := r.engine.Compile(ctx, lang, source)
	if err != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = err.Error()
		return baseReq
	}

	newVerdict := "CE"
	runMs := 0
	memKb := 0
	chkMsg := ""
	if !art.CompileError {
		stageVal.Store("downloading")
		dlErr := <-dlErrCh
		dlErrCh = nil // already drained
		if dlErr != nil {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = "fetch preview testcase failed: " + dlErr.Error()
			return baseReq
		}

		var customChecker *sandbox.CompiledChecker
		if customSpec != nil {
			stageVal.Store("compiling")
			chk, cErr := r.buildCustomChecker(ctx, job.ContestID, *customSpec)
			if cErr != nil {
				baseReq.Verdict = "JUDGE_ERROR"
				baseReq.InternalError = "custom checker build failed: " + cErr.Error()
				return baseReq
			}
			if chk.CompileError {
				msg := strings.TrimSpace(chk.CompileOutput)
				if len(msg) > 320 {
					msg = msg[:320]
				}
				baseReq.Verdict = "JUDGE_ERROR"
				baseReq.InternalError = "custom checker failed to compile: " + msg
				return baseReq
			}
			customChecker = chk
		} else if strings.EqualFold(strings.TrimSpace(checkerKind), "custom") {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = "custom checker requested without authorized problem manifest"
			return baseReq
		}

		stageVal.Store("running")
		cRes, err := r.runOneCase(ctx, art, flattenedCase{
			Ordinal: 1,
			Name:    "preview",
			InHash:  inHash,
			AnsHash: ansHash,
		}, checkerKind, customChecker, timeLimitMs, memLimitMb)
		if err != nil {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = err.Error()
			return baseReq
		}
		if cRes.Verdict == "JUDGE_ERROR" {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = cRes.CheckerMessage
			return baseReq
		}
		newVerdict = cRes.Verdict
		runMs = cRes.CPUMs
		memKb = cRes.MemoryKb
		chkMsg = cRes.CheckerMessage
	}

	baseReq.Verdict = newVerdict
	baseReq.PreviewResult = &client.PreviewResult{
		NewVerdict:     newVerdict,
		RunTimeMs:      runMs,
		MemoryKb:       memKb,
		CheckerMessage: chkMsg,
	}
	return baseReq
}

func (r *Runner) loadManifest(job *client.ClaimedJob) (*ProblemManifest, error) {
	if job.ManifestJSON == nil {
		return nil, errors.New("job has no problem manifestJson")
	}
	raw, err := json.Marshal(job.ManifestJSON)
	if err != nil {
		return nil, err
	}
	var m ProblemManifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *Runner) fetchMissing(ctx context.Context, contestID string, hashes []string) error {
	missing := r.casStore.Missing(hashes)
	if len(missing) == 0 {
		return nil
	}
	if r.peerPool != nil {
		fetched, rem := r.peerPool.FetchMissing(ctx, r.casStore, missing)
		if fetched > 0 {
			missing = rem
		}
		if len(missing) == 0 {
			return nil
		}
	}
	if r.cli == nil {
		return fmt.Errorf("missing %d CAS blob(s) with no Arena client configured", len(missing))
	}
	const batchSize = 128
	for i := 0; i < len(missing); i += batchSize {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		end := i + batchSize
		if end > len(missing) {
			end = len(missing)
		}
		if err := r.fetchChunkAdaptive(ctx, contestID, missing[i:end]); err != nil {
			return err
		}
	}
	return nil
}

func (r *Runner) fetchChunkAdaptive(ctx context.Context, contestID string, chunk []string) error {
	if len(chunk) == 0 {
		return nil
	}
	_, err := r.cli.StreamCasBatch(ctx, contestID, chunk, r.casStore.UnpackBatchReader)
	if err == nil {
		return nil
	}
	// Arena caps each fetch-batch at 32 MiB (HTTP 413): bisect cleanly when a chunk contains large blobs.
	if errors.Is(err, client.ErrBatchTooLarge) && len(chunk) > 1 {
		mid := len(chunk) / 2
		if leftErr := r.fetchChunkAdaptive(ctx, contestID, chunk[:mid]); leftErr != nil {
			return leftErr
		}
		return r.fetchChunkAdaptive(ctx, contestID, chunk[mid:])
	}
	return err
}

func (r *Runner) orderCasesForFailFast(problemID string, cases []flattenedCase, canonicalOnly bool) []flattenedCase {
	var samples []flattenedCase
	var secrets []flattenedCase
	for _, tc := range cases {
		if strings.EqualFold(tc.Group, "sample") {
			samples = append(samples, tc)
		} else {
			secrets = append(secrets, tc)
		}
	}
	sort.SliceStable(samples, func(i, j int) bool {
		if samples[i].Ordinal != samples[j].Ordinal {
			return samples[i].Ordinal < samples[j].Ordinal
		}
		return samples[i].Name < samples[j].Name
	})
	if canonicalOnly {
		sort.SliceStable(secrets, func(i, j int) bool {
			if secrets[i].Ordinal != secrets[j].Ordinal {
				return secrets[i].Ordinal < secrets[j].Ordinal
			}
			return secrets[i].Name < secrets[j].Name
		})
		return append(samples, secrets...)
	}

	items := make([]checker.OrderItem, len(secrets))
	for i, tc := range secrets {
		items[i] = checker.OrderItem{
			Index:   i,
			Ordinal: tc.Ordinal,
			Name:    tc.Name,
		}
	}
	orderedIdx := r.killTracker.OrderIndicesBySmithRule(problemID, items)
	orderedSecrets := make([]flattenedCase, len(orderedIdx))
	for i, origIdx := range orderedIdx {
		orderedSecrets[i] = secrets[origIdx]
	}
	return append(samples, orderedSecrets...)
}

func strField(m map[string]any, key string) string {
	if v, ok := m[key].(string); ok {
		return v
	}
	return ""
}

func boolField(m map[string]any, key string) bool {
	if v, ok := m[key].(bool); ok {
		return v
	}
	return false
}

func intField(m map[string]any, key string, fallback int) int {
	switch v := m[key].(type) {
	case float64:
		if v > 0 {
			return int(v)
		}
	case int:
		if v > 0 {
			return v
		}
	}
	return fallback
}

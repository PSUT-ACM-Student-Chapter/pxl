package runner

import (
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

// Runner executes claimed jobs (`submission`, `ide_run`, `shadow_testcase`) using
// local CAS, sandbox, kill-rate ordering, background progress heartbeats, and disk result spooling.
type Runner struct {
	cli           *client.MultiArenaClient
	casStore      *cas.Store
	engine        *sandbox.Engine
	killTracker   *checker.KillRateTracker
	spool         *ResultSpool
	peerPool      *peercas.Pool
	cpuScaleMilli int
	slots         int
}

// SetPeerPool attaches an optional LAN P2P CAS peer pool tried before Arena/cas-proxy (#591).
func (r *Runner) SetPeerPool(pool *peercas.Pool) {
	if r != nil {
		r.peerPool = pool
	}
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
	for _, req := range pending {
		if ctx.Err() != nil {
			break
		}
		postCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		status, err := r.cli.PostResult(postCtx, req)
		cancel()
		if err == nil {
			r.spool.Delete(req.JobID, req.AttemptEpoch)
			flushed++
			log.Printf("[spool] flushed spooled result job=%s verdict=%s status=%s", req.JobID, req.Verdict, status)
			continue
		}
		if errors.Is(err, client.ErrStaleEpoch) || errors.Is(err, client.ErrPermanentReject) {
			r.spool.Delete(req.JobID, req.AttemptEpoch)
			flushed++
			log.Printf("[spool] discarded non-retryable spooled result job=%s epoch=%d: %v", req.JobID, req.AttemptEpoch, err)
			continue
		}
		// Arena still unreachable; stop early this pass and retry on next background tick.
		break
	}
	return flushed
}

// Execute runs a single claimed job with automatic progress-coupled heartbeats,
// hard-deadline capping, 409 lease cancellation, local disk spooling, and jittered PostResult retries.
func (r *Runner) Execute(parentCtx context.Context, job *client.ClaimedJob) {
	var jobCtx context.Context
	var cancel context.CancelFunc
	if dl, err := time.Parse(time.RFC3339, job.HardDeadlineAt); err == nil && time.Until(dl) > 0 {
		jobCtx, cancel = context.WithDeadline(parentCtx, dl)
	} else {
		jobCtx, cancel = context.WithTimeout(parentCtx, 3*time.Minute)
	}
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

	if parentCtx.Err() != nil && resReq.InternalError != "" {
		return
	}

	if len(resReq.Runs) > 256 {
		resReq.Runs = resReq.Runs[:256]
	}
	if len(resReq.InternalError) > 480 {
		resReq.InternalError = resReq.InternalError[:480]
	}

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

func resolveCheckerKind(spec CheckerSpec) (string, error) {
	kind := strings.ToLower(strings.TrimSpace(spec.Kind))
	if kind == "custom" || (len(spec.Files) > 0 && kind != "default" && kind != "standard") {
		return "", errors.New("custom output validator / testlib checker is not yet enabled on this worker")
	}
	if spec.Name != "" {
		return spec.Name, nil
	}
	// Honor common DOMjudge/Kattis validator_flags (e.g. "float_tolerance 1e-6").
	flags := strings.ToLower(spec.Flags)
	if strings.Contains(flags, "1e-9") {
		return "rcmp9", nil
	}
	if strings.Contains(flags, "1e-6") {
		return "rcmp6", nil
	}
	if strings.Contains(flags, "1e-4") {
		return "rcmp4", nil
	}
	return "wcmp", nil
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

	checkerKind, chkErr := resolveCheckerKind(manifest.Checker)
	if chkErr != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = chkErr.Error()
		return baseReq
	}

	timeLimitMs := manifest.TimeLimitMs
	if timeLimitMs <= 0 {
		timeLimitMs = intField(job.Payload, "timeLimitMs", 2000)
	}
	memLimitMb := manifest.MemoryLimitMb
	if memLimitMb <= 0 {
		memLimitMb = intField(job.Payload, "memoryLimitMb", 256)
	}

	// Stage 1: Fetch missing Merkle group nodes + testcase blobs from Arena CAS in 1 batched round-trip.
	stageVal.Store("downloading")
	cases, err := r.ensureTestcasesInCas(ctx, job.ContestID, manifest)
	if err != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "cas sync failed: " + err.Error()
		return baseReq
	}
	if manifestHash != "" {
		r.casStore.MarkWarmManifest(manifestHash)
	}
	totalCases.Store(int32(len(cases)))

	// Stage 2: Compile (with local CAS compile cache + PCH/CDS/py_compile fast-lane).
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

	if len(cases) == 0 {
		baseReq.Verdict = "AC"
		return baseReq
	}

	canonicalOrder := boolField(job.Payload, "canonicalCaseOrder")
	ordered := r.orderCasesForFailFast(manifest.ProblemID, cases, canonicalOrder)
	stageVal.Store("running")

	// Split samples (always run sequentially first for deterministic sanity) from secret cases.
	sampleEnd := 0
	for sampleEnd < len(ordered) && strings.EqualFold(ordered[sampleEnd].Group, "sample") {
		sampleEnd++
	}
	samples := ordered[:sampleEnd]
	secrets := ordered[sampleEnd:]

	var allRuns []client.RunCaseResult
	maxCpu := 0
	maxMem := 0

	if len(samples) > 0 {
		sRuns, sVerdict, sCpu, sMem, sErr := r.executeCases(
			ctx,
			manifest.ProblemID,
			checkerKind,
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

	if len(secrets) == 0 {
		baseReq.Verdict = "AC"
		baseReq.RawCPUMs = maxCpu
		baseReq.MaxMemoryKb = maxMem
		baseReq.Runs = allRuns
		return baseReq
	}

	// Adaptive intra-submission fan-out on secret cases only when queue depth is 0, not canonical-order,
	// and never on `reference` pool tie-breakers (so canonical timings stay noise-free).
	fanOut := 1
	if !canonicalOrder && job.RequiredPool != "reference" && job.QueuedDepth == 0 && r.slots >= 2 && len(secrets) >= 4 {
		fanOut = 2
	}

	runs, finalVerdict, secCpu, secMem, runErr := r.executeCases(
		ctx,
		manifest.ProblemID,
		checkerKind,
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
			cRes, err := r.runOneCase(runCtx, art, tc, checkerKind, timeLimitMs, memLimitMb)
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
				cRes, err := r.runOneCase(runCtx, art, tc, checkerKind, timeLimitMs, memLimitMb)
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
		if st, sErr := os.Stat(ansPath); sErr == nil {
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

	ansFile, err := os.Open(ansPath)
	if err != nil {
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

	stageVal.Store("downloading")
	if !cas.ValidHash(inHash) || !cas.ValidHash(ansHash) {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "invalid preview testcase sha256 hash"
		return baseReq
	}
	if err := r.fetchMissing(ctx, job.ContestID, []string{inHash, ansHash}); err != nil {
		baseReq.Verdict = "JUDGE_ERROR"
		baseReq.InternalError = "fetch preview testcase failed: " + err.Error()
		return baseReq
	}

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
		stageVal.Store("running")
		cRes, err := r.runOneCase(ctx, art, flattenedCase{
			Ordinal: 1,
			Name:    "preview",
			InHash:  inHash,
			AnsHash: ansHash,
		}, checkerKind, timeLimitMs, memLimitMb)
		if err != nil {
			baseReq.Verdict = "JUDGE_ERROR"
			baseReq.InternalError = err.Error()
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

func (r *Runner) ensureTestcasesInCas(ctx context.Context, contestID string, m *ProblemManifest) ([]flattenedCase, error) {
	groupHashes := make([]string, 0, len(m.Groups))
	for _, g := range m.Groups {
		groupHashes = append(groupHashes, g.TreeHash)
	}
	if err := r.fetchMissing(ctx, contestID, groupHashes); err != nil {
		return nil, err
	}

	var leafHashes []string
	var cases []flattenedCase
	for _, g := range m.Groups {
		raw, err := r.casStore.Get(g.TreeHash)
		if err != nil {
			return nil, fmt.Errorf("read group %s: %w", g.Name, err)
		}
		var node TestcaseGroupNode
		if err := json.Unmarshal(raw, &node); err != nil {
			return nil, fmt.Errorf("decode group %s: %w", g.Name, err)
		}
		for _, tc := range node.Cases {
			leafHashes = append(leafHashes, tc.InHash, tc.AnsHash)
			cases = append(cases, flattenedCase{
				Group:   g.Name,
				Ordinal: tc.Ordinal,
				Name:    tc.Name,
				InHash:  tc.InHash,
				AnsHash: tc.AnsHash,
				AnsSize: tc.AnsBytes,
			})
		}
	}

	if err := r.fetchMissing(ctx, contestID, leafHashes); err != nil {
		return nil, err
	}
	return cases, nil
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
	const batchSize = 128
	for i := 0; i < len(missing); i += batchSize {
		end := i + batchSize
		if end > len(missing) {
			end = len(missing)
		}
		body, enc, err := r.cli.FetchCasBatch(ctx, contestID, missing[i:end])
		if err != nil {
			return err
		}
		if _, err := r.casStore.UnpackBatch(body, enc); err != nil {
			return err
		}
	}
	return nil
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

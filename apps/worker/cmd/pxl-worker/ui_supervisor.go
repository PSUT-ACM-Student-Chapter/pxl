package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/calibrate"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/doctor"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/localui"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/peercas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/runner"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sandbox"
)

var (
	cachedCalOnce sync.Once
	cachedCal     calibrate.Result
)

func getCachedCalibration() calibrate.Result {
	cachedCalOnce.Do(func() {
		log.Printf("Running CPU calibration suite...")
		cachedCal = calibrate.Run()
	})
	return cachedCal
}

func defaultEnvFilePath() string {
	if raw := strings.TrimSpace(os.Getenv("PXL_ENV_FILE")); raw != "" {
		return raw
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		cand := filepath.Join(dir, "pxl-worker.env")
		if _, statErr := os.Stat(cand); statErr == nil {
			return cand
		}
	}
	return "pxl-worker.env"
}

func overlayProcessEnv(cfg localui.WorkerConfig) localui.WorkerConfig {
	if v := strings.TrimSpace(os.Getenv("PXL_ARENAS")); v != "" {
		cfg.Arenas = v
	}
	if v := strings.TrimSpace(os.Getenv("PXL_WORKER_TOKEN")); v != "" {
		cfg.Token = v
	}
	if v := strings.TrimSpace(os.Getenv("PXL_WORKER_NAME")); v != "" {
		cfg.Name = v
	}
	if v := strings.TrimSpace(os.Getenv("PXL_WORKER_POOL")); v != "" {
		cfg.Pool = v
	}
	if n := envIntOrDefault("PXL_WORKER_SLOTS", 0); n >= 1 && n <= 32 {
		cfg.Slots = n
	}
	if v := strings.TrimSpace(os.Getenv("PXL_CAS_DIR")); v != "" {
		cfg.CasDir = v
	}
	if n := envIntOrDefault("PXL_CAS_MAX_GB", 0); n >= 1 && n <= 1024 {
		cfg.CasMaxGB = n
	}
	if v := strings.TrimSpace(os.Getenv("PXL_ISOLATION")); v != "" {
		cfg.Isolation = v
	}
	if v := strings.TrimSpace(os.Getenv("PXL_PEER_SITE")); v != "" {
		cfg.PeerSite = v
	}
	if v := strings.TrimSpace(os.Getenv("PXL_PEER_LISTEN")); v != "" {
		cfg.PeerListen = v
	}
	if v := strings.TrimSpace(os.Getenv("PXL_PEER_ADVERTISE")); v != "" {
		cfg.PeerAdvertise = v
	}
	cfg.HasToken = strings.TrimSpace(cfg.Token) != ""
	return cfg
}

// runUI launches the loopback-only embedded Local Web UI (http://127.0.0.1:8091) and
// supervises the live worker session so volunteers can pair, monitor, pause/drain,
// re-warm, and edit settings with zero CLI commands (#731).
func runUI(args []string) error {
	fs := flag.NewFlagSet("ui", flag.ExitOnError)
	listenFlag := fs.String("listen", envStrOrDefault("PXL_UI_LISTEN", "127.0.0.1:8091"), "Loopback listen address for Local Web UI (must be 127.0.0.1, localhost, or ::1)")
	envFileFlag := fs.String("env-file", defaultEnvFilePath(), "Path to pxl-worker.env config file")
	noBrowserFlag := fs.Bool("no-browser", false, "Do not automatically open the Local Web UI in the default browser")
	if err := fs.Parse(args); err != nil {
		return err
	}

	if err := localui.ValidateLoopbackAddr(*listenFlag); err != nil {
		return err
	}

	envPath, err := filepath.Abs(*envFileFlag)
	if err != nil {
		envPath = *envFileFlag
	}
	cfg, err := localui.LoadEnvFile(envPath, localui.DefaultWorkerConfig(defaultCasDir()))
	if err != nil {
		log.Printf("[ui] warning: could not read %s: %v", envPath, err)
	}
	cfg = overlayProcessEnv(cfg)
	_ = os.Unsetenv("PXL_WORKER_TOKEN")

	rootCtx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	state := localui.NewRuntimeState(version, envPath, cfg)

	// Run initial Doctor check asynchronously so the UI opens immediately.
	go func() {
		rep := doctor.Run(cfg.CasDir)
		state.SetDoctor(&rep)
	}()

	var controlMu sync.Mutex // serializes SaveEnvFile + SetConfig
	var rewarmCh = make(chan struct{}, 1)
	var reloadCh = make(chan struct{}, 1)
	supervisorDone := make(chan struct{})

	requestReload := func() {
		select {
		case reloadCh <- struct{}{}:
		default:
		}
	}

	triggerRewarm := func() {
		select {
		case rewarmCh <- struct{}{}:
		default:
		}
	}

	// Single serialized supervisor goroutine owns worker session start/drain/restart so
	// HTTP handlers never block on in-flight job drains (>30s WriteTimeout) and rapid clicks coalesce cleanly.
	go func() {
		defer close(supervisorDone)
		var sessCancel context.CancelFunc
		var sessDone chan struct{}
		stopActive := func() {
			if sessCancel != nil {
				sessCancel()
			}
			if sessDone != nil {
				<-sessDone
			}
			sessCancel = nil
			sessDone = nil
		}
		defer stopActive()

		for {
			select {
			case <-rootCtx.Done():
				return
			case <-reloadCh:
				stopActive()
				if rootCtx.Err() != nil {
					return
				}
				nextCfg := state.ConfigCopy()
				if strings.TrimSpace(nextCfg.Token) == "" {
					state.SetState("unconfigured", "")
					continue
				}
				sCtx, cancel := context.WithCancel(rootCtx)
				done := make(chan struct{})
				sessCancel = cancel
				sessDone = done
				state.SetState("connecting", "")
				go func(c localui.WorkerConfig) {
					defer close(done)
					runSupervisedWorkerLoop(sCtx, c, state, rewarmCh)
				}(nextCfg)
			}
		}
	}()

	uiSrv := localui.NewServer(state, localui.Controls{
		ApplyConfig: func(nextCfg localui.WorkerConfig) error {
			controlMu.Lock()
			defer controlMu.Unlock()
			if err := localui.SaveEnvFile(envPath, nextCfg); err != nil {
				return fmt.Errorf("save %s: %w", envPath, err)
			}
			state.SetConfig(nextCfg)
			state.SetLocalPaused(false)
			if strings.TrimSpace(nextCfg.Token) != "" {
				state.SetState("connecting", "")
			} else {
				state.SetState("unconfigured", "")
			}
			state.AddEvent("info", "Configuration saved", fmt.Sprintf("Pool=%s, Slots=%d", nextCfg.Pool, nextCfg.Slots), 0)
			requestReload()
			return nil
		},
		TriggerRewarm: triggerRewarm,
		TriggerReconnect: func() {
			state.SetLocalPaused(false)
			if strings.TrimSpace(state.ConfigCopy().Token) != "" {
				state.SetState("connecting", "")
			}
			requestReload()
		},
		SetLocalPaused: func(paused bool) {
			state.SetLocalPaused(paused)
		},
		RunDoctor: func(casDir string) *doctor.Report {
			rep := doctor.Run(casDir)
			return &rep
		},
	})

	ln, err := net.Listen("tcp", *listenFlag)
	if err != nil {
		return fmt.Errorf("listen local UI on %s: %w", *listenFlag, err)
	}
	httpSrv := &http.Server{
		Handler:           uiSrv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       20 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	uiURL := "http://" + ln.Addr().String()
	log.Printf("PXL Judge Worker Local Web UI listening at %s (loopback-only)", uiURL)
	go func() {
		if err := httpSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Printf("[ui] server error: %v", err)
		}
	}()

	if !*noBrowserFlag {
		localui.OpenBrowser(uiURL)
	}

	// Start worker immediately if token is already saved in pxl-worker.env or env vars.
	if cfg.HasToken {
		requestReload()
	}

	<-rootCtx.Done()
	log.Printf("Shutdown signal received — stopping Local Web UI and draining worker cleanly...")
	shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	_ = httpSrv.Shutdown(shutCtx)
	cancel()

	<-supervisorDone
	return nil
}

// runSupervisedWorkerLoop keeps reconnecting with backoff if initial registration fails
// (e.g. Arena temporarily unreachable during lab boot) until ctx is canceled.
func runSupervisedWorkerLoop(ctx context.Context, cfg localui.WorkerConfig, state *localui.RuntimeState, rewarmCh chan struct{}) {
	backoff := 2 * time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		err := runWorkerSession(ctx, cfg, state, rewarmCh)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			log.Printf("[worker] session error: %v (retrying in %s)", err, backoff)
			state.SetState("reconnecting", err.Error())
			state.AddEvent("err", "Connection error", err.Error(), 0)
		}
		t := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
		if backoff < 15*time.Second {
			backoff *= 2
			if backoff > 15*time.Second {
				backoff = 15 * time.Second
			}
		}
	}
}

// runWorkerSession executes one full calibrated worker lifecycle: CAS open, sandbox init,
// CPU calibration, registration, auto-prewarm (CAS + custom checkers + C++ PCH),
// live warmth telemetry reporting, and slot-guarded job claiming.
func runWorkerSession(ctx context.Context, cfg localui.WorkerConfig, state *localui.RuntimeState, externalRewarmCh chan struct{}) error {
	name := strings.TrimSpace(cfg.Name)
	if name == "" {
		host, _ := os.Hostname()
		if host == "" {
			host = "pxl-worker"
		}
		name = host
	}
	slots := cfg.Slots
	if slots < 1 {
		slots = 1
	}
	if slots > 32 {
		slots = 32
	}
	casDir := strings.TrimSpace(cfg.CasDir)
	if casDir == "" {
		casDir = defaultCasDir()
	}
	casMaxGB := cfg.CasMaxGB
	if casMaxGB < 1 {
		casMaxGB = 4
	}
	isoMode := strings.TrimSpace(cfg.Isolation)
	if isoMode == "" {
		isoMode = "auto"
	}
	pool := strings.TrimSpace(cfg.Pool)
	if pool == "" {
		pool = "official"
	}

	endpoints := strings.Split(cfg.Arenas, ",")
	cli, err := client.New(endpoints, cfg.Token)
	if err != nil {
		return err
	}

	releaseCasLock, err := acquireCasDirLock(casDir)
	if err != nil {
		return err
	}
	defer releaseCasLock()

	maxBytes := int64(casMaxGB) * 1024 * 1024 * 1024
	store, err := cas.Open(casDir, maxBytes)
	if err != nil {
		return fmt.Errorf("open CAS: %w", err)
	}

	eng, err := sandbox.NewEngine(store, isoMode, slots)
	if err != nil {
		return fmt.Errorf("init sandbox: %w", err)
	}

	peerAdvertise := strings.TrimSpace(cfg.PeerAdvertise)
	peerListen := strings.TrimSpace(cfg.PeerListen)
	if (peerListen != "") != (peerAdvertise != "") {
		return fmt.Errorf("--peer-listen and --peer-advertise must both be set together (or both omitted)")
	}
	if peerAdvertise != "" {
		validPeer, err := peercas.ValidatePeerURL(peerAdvertise)
		if err != nil {
			return fmt.Errorf("invalid --peer-advertise URL: %w", err)
		}
		peerAdvertise = validPeer
	}
	peerSiteRaw := strings.TrimSpace(cfg.PeerSite)
	peerSite, err := peercas.NormalizePeerSite(peerSiteRaw)
	if err != nil {
		return fmt.Errorf("invalid --peer-site: %w", err)
	}
	if peerSiteRaw != "" && peerSite == "" && peerAdvertise != "" {
		return fmt.Errorf("--peer-site cannot be %q when --peer-listen/--peer-advertise is enabled", peerSiteRaw)
	}
	if peerSite == "" && peerAdvertise != "" {
		peerSite = "default"
	}

	cal := getCachedCalibration()
	log.Printf("Calibration complete: scale=%.2fx (%d milli, %dms), isolation=%s, toolchain=%s",
		float64(cal.CPUScaleMilli)/1000.0, cal.CPUScaleMilli, cal.ElapsedMs, eng.IsolationMode(), eng.ToolchainHash())

	usedB, maxB := store.DiskStats()
	if state != nil {
		state.SetWarmth(localui.WarmthSnapshot{
			WarmProblems: len(store.WarmManifests()),
			PCHReady:     eng.PCHReady(),
			CASUsedBytes: usedB,
			CASMaxBytes:  maxB,
			PrewarmState: "idle",
		})
	}

	var initialWarmth *client.WarmthTelemetry
	if state != nil {
		initialWarmth = state.WarmthTelemetry()
	} else {
		initialWarmth = &client.WarmthTelemetry{
			WarmProblemCount: len(store.WarmManifests()),
			PCHReady:         eng.PCHReady(),
			CASUsedMb:        int(usedB / (1024 * 1024)),
			CASMaxMb:         int(maxB / (1024 * 1024)),
			PrewarmState:     "idle",
		}
	}

	var peerLn net.Listener
	if pool != "ide" && peerSite != "" && peerListen != "" {
		ln, lErr := net.Listen("tcp", peerListen)
		if lErr != nil {
			log.Printf("[peercas] warning: cannot bind %s (%v); clearing advertised peer URL and continuing without local P2P CAS server", peerListen, lErr)
			peerAdvertise = ""
		} else {
			peerLn = ln
		}
	}

	regReq := client.RegisterRequest{
		Name:          name,
		Pool:          pool,
		Arch:          runtime.GOARCH,
		IsolationMode: eng.IsolationMode(),
		CPUScaleMilli: cal.CPUScaleMilli,
		Slots:         slots,
		WarmProblems:  store.WarmManifests(),
		PeerURL:       peerAdvertise,
		PeerSite:      peerSite,
		Warmth:        initialWarmth,
	}

	regResp, err := cli.Register(ctx, regReq)
	if err != nil {
		if peerLn != nil {
			_ = peerLn.Close()
		}
		return fmt.Errorf("initial registration failed: %w", err)
	}
	effectiveScale := regResp.Worker.CPUScaleMilli
	if effectiveScale <= 0 {
		effectiveScale = cal.CPUScaleMilli
	}
	log.Printf("Connected as worker %s (pool=%s, status=%s, slots=%d, scale=%d)",
		regResp.Worker.WorkerID, regResp.Worker.Pool, regResp.Worker.Status, slots, effectiveScale)

	if state != nil {
		state.SetConnection(
			regResp.Worker.Status,
			regResp.Worker.WorkerID,
			cli.ActiveEndpoint(),
			cli.Endpoints(),
			cli.LastRTTMs(),
			effectiveScale,
			eng.IsolationMode(),
			eng.ToolchainHash(),
			"",
		)
		state.AddEvent("ok", "Connected to Arena", fmt.Sprintf("%s (%s pool, %d slots)", cli.ActiveEndpoint(), regResp.Worker.Pool, slots), 0)
	}

	// Leaderless LAN P2P CAS client pool + optional read-only LAN server (non-IDE workers with an active LAN site only).
	peerTokens := &peercas.TokenRing{}
	var peerPool *peercas.Pool
	var peerSrv *http.Server
	var stopPeerOnce sync.Once
	var peerStopped atomic.Bool
	stopPeerServer := func() {
		peerStopped.Store(true)
		peerTokens.Clear()
		stopPeerOnce.Do(func() {
			if peerSrv != nil {
				shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				_ = peerSrv.Shutdown(shutCtx)
				cancel()
			} else if peerLn != nil {
				_ = peerLn.Close()
			}
		})
	}
	if regResp.Worker.Pool != "ide" && peerSite != "" {
		peerPool = peercas.NewPool(peerAdvertise, peerTokens)
		applyPeerDiscovery(peerPool, regResp.Peers, regResp.PeerAuthTokens)
		defer peerPool.CloseIdleConnections()

		if peerLn != nil {
			ln := peerLn
			peerSrv = &http.Server{
				Handler:           peercas.NewServer(store, peerTokens).Handler(),
				ReadHeaderTimeout: 5 * time.Second,
				ReadTimeout:       15 * time.Second,
				WriteTimeout:      30 * time.Second,
				IdleTimeout:       60 * time.Second,
			}
			go func() {
				log.Printf("[peercas] serving read-only authenticated LAN CAS on %s (site=%s, advertised=%s)", ln.Addr().String(), peerSite, peerAdvertise)
				if err := peerSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
					log.Printf("[peercas] server error: %v", err)
				}
			}()
		} else {
			log.Printf("[peercas] LAN P2P CAS client enabled (site=%s, read-only)", peerSite)
		}
	} else if peerLn != nil {
		_ = peerLn.Close()
		peerLn = nil
	}

	jobRunner := runner.New(cli, store, eng, effectiveScale, slots)
	if peerPool != nil {
		jobRunner.SetPeerPool(peerPool)
	}
	if state != nil {
		jobRunner.SetActivityHook(state.HandleRunnerEvent)
	}

	var workerStatus atomic.Value
	workerStatus.Store(regResp.Worker.Status)
	var bgWg sync.WaitGroup

	// Thread-safe warmth telemetry snapshot used in CLI mode (when state == nil) and synced with Local UI.
	var warmthMu sync.RWMutex
	lastWarmth := initialWarmth
	setWarmth := func(snap localui.WarmthSnapshot) {
		if state != nil {
			state.SetWarmth(snap)
		}
		warmthMu.Lock()
		lastWarmth = &client.WarmthTelemetry{
			WarmProblemCount: snap.WarmProblems,
			TotalProblems:    snap.TotalProblems,
			CheckersReady:    snap.CheckersReady,
			CheckersTotal:    snap.CheckersTotal,
			PCHReady:         snap.PCHReady,
			CASUsedMb:        int(snap.CASUsedBytes / (1024 * 1024)),
			CASMaxMb:         int(snap.CASMaxBytes / (1024 * 1024)),
			PrewarmState:     snap.PrewarmState,
		}
		warmthMu.Unlock()
	}
	getWarmth := func() *client.WarmthTelemetry {
		warmthMu.RLock()
		w := lastWarmth
		warmthMu.RUnlock()
		if w == nil {
			return nil
		}
		cp := *w
		return &cp
	}

	prewarmCh := make(chan struct{}, 1)
	if externalRewarmCh != nil {
		// Bridge external UI manual rewarm triggers into this session's prewarm loop.
		bgWg.Add(1)
		go func() {
			defer bgWg.Done()
			for {
				select {
				case <-ctx.Done():
					return
				case <-externalRewarmCh:
					select {
					case prewarmCh <- struct{}{}:
					default:
					}
				}
			}
		}()
	}

	// Automatic background pre-warming (#731):
	// Runs immediately on worker connect, retries in 15s if initial pass fails (transient Arena hiccup),
	// whenever `prewarmHash` changes mid-contest on problem publish/edit, on manual UI "Re-Warm Now",
	// and every 90s as a safety net — building C++ PCH, syncing CAS blobs, and pre-compiling custom
	// testlib.h checkers without blocking incoming P0 submissions.
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		warmSucceeded := runFullPrewarmPass(ctx, cli, store, eng, regResp.Worker.Pool, peerPool, peerAdvertise, peerSite, &peerStopped, &workerStatus, setWarmth, state)
		ticker := time.NewTicker(90 * time.Second)
		defer ticker.Stop()
		var retryTimer *time.Timer
		var retryCh <-chan time.Time
		if !warmSucceeded {
			retryTimer = time.NewTimer(15 * time.Second)
			retryCh = retryTimer.C
		}
		stopRetry := func() {
			if retryTimer != nil {
				retryTimer.Stop()
				retryTimer = nil
				retryCh = nil
			}
		}
		defer stopRetry()

		runPass := func() {
			if runFullPrewarmPass(ctx, cli, store, eng, regResp.Worker.Pool, peerPool, peerAdvertise, peerSite, &peerStopped, &workerStatus, setWarmth, state) {
				warmSucceeded = true
				stopRetry()
			} else if !warmSucceeded {
				stopRetry()
				retryTimer = time.NewTimer(15 * time.Second)
				retryCh = retryTimer.C
			}
		}

		for {
			select {
			case <-ctx.Done():
				return
			case <-prewarmCh:
				runPass()
			case <-retryCh:
				runPass()
			case <-ticker.C:
				runPass()
			}
		}
	}()

	// Periodic LRU disk quota & 5-minute student compile-cache cleanup in background.
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if removed, err := store.PruneLRU(); err == nil && removed > 0 {
					log.Printf("CAS LRU pruned %d old object(s)/cache(s)", removed)
				}
			}
		}
	}()

	// Periodic spool flush for any completed results persisted during brief Arena outages (#590).
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		jobRunner.FlushSpool(ctx)
		for {
			wait := runner.JitterDuration(10*time.Second, 0.25)
			t := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				t.Stop()
				return
			case <-t.C:
				jobRunner.FlushSpool(ctx)
			}
		}
	}()

	// Single claimer loop guarded by a slot semaphore (micro-batching #589 + auto-prewarm hash trigger #731).
	const maxClaimBatch = 4
	slotSem := make(chan struct{}, slots)
	jobRunner.SetSlotSem(slotSem)
	releaseSlots := func(n int) {
		for i := 0; i < n; i++ {
			<-slotSem
		}
	}
	var wg sync.WaitGroup
	backoff := 500 * time.Millisecond
	lastPrewarmHash := ""

	// Bounded shutdown drain context: once session ctx cancels, in-flight jobs get 12s to finish
	// and run `defer isolate --cleanup` before Docker (15s) or systemd (30s) sends SIGKILL.
	execCtx, execCancel := context.WithCancel(context.Background())
	defer execCancel()
	go func() {
		<-ctx.Done()
		t := time.NewTimer(12 * time.Second)
		defer t.Stop()
		select {
		case <-t.C:
			execCancel()
		case <-execCtx.Done():
		}
	}()

claimLoop:
	for {
		// Honor 1-click Pause (Drain) from Local Web UI cleanly without dropping in-flight jobs.
		if state != nil && state.IsLocalPaused() {
			t := time.NewTimer(1 * time.Second)
			select {
			case <-ctx.Done():
				t.Stop()
				break claimLoop
			case <-t.C:
			}
			continue
		}

		select {
		case <-ctx.Done():
			break claimLoop
		case slotSem <- struct{}{}:
		}

		reserved := 1
		for reserved < maxClaimBatch && reserved < slots {
			select {
			case slotSem <- struct{}{}:
				reserved++
			default:
				goto doClaim
			}
		}

	doClaim:
		claimStart := time.Now()
		claimResp, err := cli.Claim(ctx, client.ClaimRequest{
			WarmProblems: store.WarmManifests(),
			WaitMs:       3500,
			MaxJobs:      reserved,
			Warmth:       getWarmth(),
		})
		if err != nil {
			releaseSlots(reserved)
			if ctx.Err() != nil {
				break claimLoop
			}
			if state != nil {
				state.SetState("reconnecting", err.Error())
			}
			wait := runner.JitterDuration(backoff, 0.30)
			log.Printf("[claimer] claim error: %v (retrying in %s)", err, wait.Round(time.Millisecond))
			t := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				t.Stop()
				break claimLoop
			case <-t.C:
			}
			if backoff < 5*time.Second {
				backoff *= 2
				if backoff > 5*time.Second {
					backoff = 5 * time.Second
				}
			}
			continue
		}
		backoff = 500 * time.Millisecond
		if claimResp.WorkerStatus != "" {
			workerStatus.Store(claimResp.WorkerStatus)
			if state != nil {
				state.SetState(claimResp.WorkerStatus, "")
				state.SetPing(cli.ActiveEndpoint(), cli.LastRTTMs())
			}
		}

		// Auto-prewarm immediately whenever Arena reports a mid-contest problem revision change (#731).
		if claimResp.PrewarmHash != "" && claimResp.PrewarmHash != lastPrewarmHash {
			if lastPrewarmHash != "" {
				log.Printf("[prewarm] detected contest snapshot update (%s -> %s), syncing delta in background", lastPrewarmHash, claimResp.PrewarmHash)
				select {
				case prewarmCh <- struct{}{}:
				default:
				}
			}
			lastPrewarmHash = claimResp.PrewarmHash
		}

		if claimResp.WorkerStatus == "draining" || claimResp.WorkerStatus == "quarantined" || claimResp.WorkerStatus == "revoked" {
			switch claimResp.WorkerStatus {
			case "quarantined":
				peerTokens.Clear()
			case "revoked":
				stopPeerServer()
			}
			releaseSlots(reserved)
			wait := runner.JitterDuration(5*time.Second, 0.20)
			log.Printf("[claimer] worker status=%s, idling %s", claimResp.WorkerStatus, wait.Round(time.Millisecond))
			t := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				t.Stop()
				break claimLoop
			case <-t.C:
			}
			continue
		}

		claimedJobs := claimResp.ClaimedJobs()
		if len(claimedJobs) == 0 {
			releaseSlots(reserved)
			if time.Since(claimStart) < 500*time.Millisecond {
				wait := runner.JitterDuration(750*time.Millisecond, 0.25)
				t := time.NewTimer(wait)
				select {
				case <-ctx.Done():
					t.Stop()
					break claimLoop
				case <-t.C:
				}
			}
			continue
		}
		if len(claimedJobs) < reserved {
			releaseSlots(reserved - len(claimedJobs))
		}

		for idx, claimed := range claimedJobs {
			job := claimed
			needsSlot := idx >= reserved
			wg.Add(1)
			go func() {
				defer wg.Done()
				if needsSlot {
					slotSem <- struct{}{}
				}
				defer func() {
					<-slotSem
				}()
				jobRunner.Execute(execCtx, job)
			}()
		}
	}

	log.Printf("Draining in-flight job(s) and background tasks cleanly...")
	stopPeerServer()
	wg.Wait()
	bgWg.Wait()
	log.Printf("Worker session drained cleanly.")
	return nil
}

// runFullPrewarmPass builds the C++ PCH header once, syncs missing CAS manifests & blobs
// (P2P peers first, then Arena packfiles), pins active contest hashes, pre-compiles every
// custom testlib.h checker in local cache, and updates live warmth telemetry (#731).
func runFullPrewarmPass(
	ctx context.Context,
	cli *client.MultiArenaClient,
	store *cas.Store,
	eng *sandbox.Engine,
	workerPool string,
	peerPool *peercas.Pool,
	peerAdvertise, peerSite string,
	peerStopped *atomic.Bool,
	statusVal *atomic.Value,
	setWarmth func(localui.WarmthSnapshot),
	state *localui.RuntimeState,
) bool {
	isBlocked := func() bool {
		s, _ := statusVal.Load().(string)
		return s == "draining" || s == "quarantined" || s == "revoked"
	}
	if isBlocked() {
		return false
	}

	// Step 1: Ensure C++20 bits/stdc++.h.gch precompiled header is built (helps both contest & IDE workers).
	pchReady := eng.EnsureCppPCH(ctx)

	usedB, maxB := store.DiskStats()
	if workerPool == "ide" {
		setWarmth(localui.WarmthSnapshot{
			PCHReady:      pchReady,
			CASUsedBytes:  usedB,
			CASMaxBytes:   maxB,
			PrewarmState:  "ready",
			LastPrewarmAt: time.Now().UTC().Format(time.RFC3339),
		})
		return true
	}

	setWarmth(localui.WarmthSnapshot{
		WarmProblems: len(store.WarmManifests()),
		PCHReady:     pchReady,
		CASUsedBytes: usedB,
		CASMaxBytes:  maxB,
		PrewarmState: "warming",
	})

	prewarmCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()

	advertise := peerAdvertise
	activeSite := peerSite
	if peerStopped != nil && peerStopped.Load() {
		advertise = ""
		activeSite = ""
	}
	resp, err := cli.FetchPrewarmTargets(prewarmCtx, advertise, activeSite)
	if err != nil {
		if ctx.Err() == nil {
			log.Printf("[prewarm] fetch targets skipped: %v", err)
		}
		usedB, maxB = store.DiskStats()
		setWarmth(localui.WarmthSnapshot{
			WarmProblems: len(store.WarmManifests()),
			PCHReady:     pchReady,
			CASUsedBytes: usedB,
			CASMaxBytes:  maxB,
			PrewarmState: "idle",
		})
		return false
	}
	if isBlocked() || (peerStopped != nil && peerStopped.Load()) {
		return false
	}
	applyPeerDiscovery(peerPool, resp.Peers, resp.PeerAuthTokens)

	// Pin all active-contest manifests and testcase blobs so PruneLRU never evicts them mid-contest (#728).
	activeHashes := make([]string, 0, len(resp.Targets)*16)
	for _, target := range resp.Targets {
		if cas.ValidHash(target.ManifestSha256) {
			activeHashes = append(activeHashes, target.ManifestSha256)
		}
		activeHashes = append(activeHashes, target.OrderedHashes...)
	}
	store.SetPinnedHashes(activeHashes)

	totalTargets := len(resp.Targets)
	warmCount := 0
	warmedNow := 0
	blobsFetched := 0
	peerBlobsFetched := 0
	checkersTotal := 0
	checkersReady := 0
	const maxChunksPerProblem = 16

	for _, target := range resp.Targets {
		if ctx.Err() != nil || isBlocked() || (peerStopped != nil && peerStopped.Load()) {
			return false
		}
		if !cas.ValidHash(target.ManifestSha256) || len(target.OrderedHashes) == 0 {
			continue
		}
		problemWarm := false
		if _, alreadyComplete := store.EncodeHaveBitset(target.OrderedHashes); alreadyComplete {
			store.MarkWarmManifest(target.ManifestSha256)
			problemWarm = true
		} else {
			// Try leaderless LAN P2P peers first to offload the primary VPS (#591).
			if peerPool != nil {
				if missing := store.Missing(target.OrderedHashes); len(missing) > 0 {
					if n, _ := peerPool.FetchMissing(prewarmCtx, store, missing); n > 0 {
						peerBlobsFetched += n
						if _, nowComplete := store.EncodeHaveBitset(target.OrderedHashes); nowComplete {
							store.MarkWarmManifest(target.ManifestSha256)
							warmedNow++
							problemWarm = true
						}
					}
				}
			}
			for chunk := 0; !problemWarm && chunk < maxChunksPerProblem; chunk++ {
				if ctx.Err() != nil || isBlocked() || (peerStopped != nil && peerStopped.Load()) {
					return false
				}
				bitset, allPresent := store.EncodeHaveBitset(target.OrderedHashes)
				if allPresent {
					store.MarkWarmManifest(target.ManifestSha256)
					if chunk > 0 {
						warmedNow++
					}
					problemWarm = true
					break
				}
				b64 := ""
				for _, b := range bitset {
					if b != 0 {
						b64 = base64.StdEncoding.EncodeToString(bitset)
						break
					}
				}
				n, _, status, err := cli.StreamManifestPack(
					prewarmCtx,
					target.ContestID,
					target.ManifestSha256,
					b64,
					store.UnpackBatchReader,
				)
				if err != nil {
					log.Printf("[prewarm] problem %s manifest pack error: %v", target.Letter, err)
					break
				}
				if status == 204 {
					if _, verified := store.EncodeHaveBitset(target.OrderedHashes); verified {
						store.MarkWarmManifest(target.ManifestSha256)
						if chunk > 0 {
							warmedNow++
						}
						problemWarm = true
					}
					break
				}
				blobsFetched += n
				if n == 0 {
					break
				}
				if _, nowComplete := store.EncodeHaveBitset(target.OrderedHashes); nowComplete {
					store.MarkWarmManifest(target.ManifestSha256)
					warmedNow++
					problemWarm = true
					break
				}
			}
		}

		if problemWarm {
			warmCount++
			hasCustom, compiledOk := precompileCustomCheckerFromCAS(prewarmCtx, store, eng, target.ManifestSha256)
			if hasCustom {
				checkersTotal++
				if compiledOk {
					checkersReady++
				}
			}
		}

		usedB, maxB = store.DiskStats()
		setWarmth(localui.WarmthSnapshot{
			WarmProblems:  warmCount,
			TotalProblems: totalTargets,
			CheckersReady: checkersReady,
			CheckersTotal: checkersTotal,
			PCHReady:      pchReady,
			CASUsedBytes:  usedB,
			CASMaxBytes:   maxB,
			PrewarmState:  "warming",
		})
	}

	usedB, maxB = store.DiskStats()
	finalState := "ready"
	if totalTargets > 0 && warmCount < totalTargets {
		finalState = "idle"
	}
	setWarmth(localui.WarmthSnapshot{
		WarmProblems:  warmCount,
		TotalProblems: totalTargets,
		CheckersReady: checkersReady,
		CheckersTotal: checkersTotal,
		PCHReady:      pchReady,
		CASUsedBytes:  usedB,
		CASMaxBytes:   maxB,
		PrewarmState:  finalState,
		LastPrewarmAt: time.Now().UTC().Format(time.RFC3339),
	})

	if warmedNow > 0 || blobsFetched > 0 || peerBlobsFetched > 0 {
		msg := fmt.Sprintf("Warmed %d/%d problems (%d peer + %d Arena blobs, %d/%d custom checkers)",
			warmCount, totalTargets, peerBlobsFetched, blobsFetched, checkersReady, checkersTotal)
		log.Printf("[prewarm] %s", msg)
		if state != nil {
			state.AddEvent("ok", "Auto pre-warm complete", msg, 0)
		}
	}
	return totalTargets == 0 || warmCount >= totalTargets
}

func precompileCustomCheckerFromCAS(ctx context.Context, store *cas.Store, eng *sandbox.Engine, manifestSha256 string) (hasCustom bool, ok bool) {
	raw, err := store.Get(manifestSha256)
	if err != nil {
		return false, false
	}
	var manifest runner.ProblemManifest
	if err := json.Unmarshal(raw, &manifest); err != nil {
		return false, false
	}
	if strings.ToLower(strings.TrimSpace(manifest.Checker.Kind)) != "custom" || len(manifest.Checker.Files) == 0 {
		return false, false
	}
	files := make([]sandbox.CheckerFile, 0, len(manifest.Checker.Files))
	for _, f := range manifest.Checker.Files {
		data, err := store.Get(f.Sha256)
		if err != nil {
			return true, false
		}
		files = append(files, sandbox.CheckerFile{
			Path:   f.Path,
			Sha256: f.Sha256,
			Bytes:  data,
		})
	}
	compiled, err := eng.CompileCustomChecker(ctx, sandbox.CustomCheckerSpec{
		Protocol: manifest.Checker.Protocol,
		Flags:    manifest.Checker.Flags,
		Files:    files,
	})
	if err != nil || compiled == nil || compiled.CompileError {
		if err != nil {
			log.Printf("[prewarm] custom checker pre-compile failed (%s): %v", manifestSha256[:12], err)
		}
		return true, false
	}
	return true, true
}

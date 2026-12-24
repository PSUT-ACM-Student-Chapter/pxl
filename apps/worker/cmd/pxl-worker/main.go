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
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/calibrate"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/casproxy"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/clustersync"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/doctor"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/runner"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sandbox"
)

const version = "0.4.0"

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(2)
	}

	switch os.Args[1] {
	case "version", "--version", "-v":
		fmt.Printf("pxl-worker %s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
	case "calibrate":
		res := calibrate.Run()
		fmt.Printf("cpu_scale_milli=%d (%.2fx reference) elapsed=%dms checksum=%x\n",
			res.CPUScaleMilli, float64(res.CPUScaleMilli)/1000.0, res.ElapsedMs, res.Checksum)
	case "doctor":
		if err := runDoctor(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker doctor: %v", err)
		}
	case "cas-proxy":
		if err := runCasProxy(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker cas-proxy: %v", err)
		}
	case "cluster-sync":
		if err := runClusterSync(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker cluster-sync: %v", err)
		}
	case "join":
		if err := runJoin(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker: %v", err)
		}
	default:
		printUsage()
		os.Exit(2)
	}
}

func printUsage() {
	fmt.Println("Usage:")
	fmt.Println("  PXL_WORKER_TOKEN=... pxl-worker join --arenas <url1,url2> [--name <name>] [--pool reference|official|ide] [--slots N] [--cas-dir /var/lib/pxl-cas] [--cas-max-gb 4] [--isolation auto|isolate|process]")
	fmt.Println("  pxl-worker cas-proxy --upstream <url> [--listen 0.0.0.0:8090] [--cas-dir /var/lib/pxl-cas-proxy] [--cas-max-gb 16]")
	fmt.Println("  PXL_NODE_TOKEN=... pxl-worker cluster-sync --primary <url> --local <url> --contest-id <uuid> [--health-listen 127.0.0.1:8095]")
	fmt.Println("  pxl-worker doctor [--cas-dir /var/lib/pxl-cas] [--json]")
	fmt.Println("  pxl-worker calibrate")
	fmt.Println("  pxl-worker version")
}

func envIntOrDefault(key string, fallback int) int {
	if raw := strings.TrimSpace(os.Getenv(key)); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			return v
		}
	}
	return fallback
}

func envStrOrDefault(key, fallback string) string {
	if raw := strings.TrimSpace(os.Getenv(key)); raw != "" {
		return raw
	}
	return fallback
}

func runJoin(args []string) error {
	fs := flag.NewFlagSet("join", flag.ExitOnError)
	arenasFlag := fs.String("arenas", os.Getenv("PXL_ARENAS"), "Comma-separated Arena HTTPS base URLs")
	tokenFlag := fs.String("token", os.Getenv("PXL_WORKER_TOKEN"), "Worker bearer token (prefer PXL_WORKER_TOKEN env var)")
	nameFlag := fs.String("name", os.Getenv("PXL_WORKER_NAME"), "Human-readable worker name (defaults to hostname)")
	poolFlag := fs.String("pool", envStrOrDefault("PXL_WORKER_POOL", "official"), "Worker pool: reference, official, or ide")
	slotsFlag := fs.Int("slots", envIntOrDefault("PXL_WORKER_SLOTS", max(1, runtime.NumCPU()/2)), "Number of concurrent judging slots")
	casDirFlag := fs.String("cas-dir", envStrOrDefault("PXL_CAS_DIR", defaultCasDir()), "Local immutable CAS directory")
	casMaxGbFlag := fs.Int("cas-max-gb", envIntOrDefault("PXL_CAS_MAX_GB", 4), "Maximum local CAS disk quota in GiB")
	isoFlag := fs.String("isolation", envStrOrDefault("PXL_ISOLATION", "auto"), "Sandbox isolation mode: auto, isolate, or process")
	if err := fs.Parse(args); err != nil {
		return err
	}

	name := strings.TrimSpace(*nameFlag)
	if name == "" {
		host, _ := os.Hostname()
		if host == "" {
			host = "pxl-worker"
		}
		name = host
	}
	slots := *slotsFlag
	if slots < 1 {
		slots = 1
	}
	if slots > 32 {
		slots = 32
	}

	endpoints := strings.Split(*arenasFlag, ",")
	cli, err := client.New(endpoints, *tokenFlag)
	if err != nil {
		return err
	}

	maxBytes := int64(*casMaxGbFlag) * 1024 * 1024 * 1024
	store, err := cas.Open(*casDirFlag, maxBytes)
	if err != nil {
		return fmt.Errorf("open CAS: %w", err)
	}

	eng, err := sandbox.NewEngine(store, *isoFlag, slots)
	if err != nil {
		return fmt.Errorf("init sandbox: %w", err)
	}

	log.Printf("Running CPU calibration suite...")
	cal := calibrate.Run()
	log.Printf("Calibration complete: scale=%.2fx (%d milli, %dms), isolation=%s, toolchain=%s",
		float64(cal.CPUScaleMilli)/1000.0, cal.CPUScaleMilli, cal.ElapsedMs, eng.IsolationMode(), eng.ToolchainHash())

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	regReq := client.RegisterRequest{
		Name:          name,
		Pool:          *poolFlag,
		Arch:          runtime.GOARCH,
		IsolationMode: eng.IsolationMode(),
		CPUScaleMilli: cal.CPUScaleMilli,
		Slots:         slots,
		WarmProblems:  store.WarmManifests(),
	}

	regResp, err := cli.Register(ctx, regReq)
	if err != nil {
		return fmt.Errorf("initial registration failed: %w", err)
	}
	effectiveScale := regResp.Worker.CPUScaleMilli
	if effectiveScale <= 0 {
		effectiveScale = cal.CPUScaleMilli
	}
	log.Printf("Connected as worker %s (pool=%s, status=%s, slots=%d, scale=%d)",
		regResp.Worker.WorkerID, regResp.Worker.Pool, regResp.Worker.Status, slots, effectiveScale)

	jobRunner := runner.New(cli, store, eng, effectiveScale, slots)

	var workerStatus atomic.Value
	workerStatus.Store(regResp.Worker.Status)
	var bgWg sync.WaitGroup

	// Background CAS pre-warming: downloads missing contest testcases via compact bitset packfiles
	// so every worker is 100% warm before minute 0:00 (and after staff clicks Pre-Warm Workers).
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		runPrewarmPass(ctx, cli, store, &workerStatus)
		ticker := time.NewTicker(90 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runPrewarmPass(ctx, cli, store, &workerStatus)
			}
		}
	}()

	// Periodic LRU disk quota cleanup in background.
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		ticker := time.NewTicker(10 * time.Minute)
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

	// Single claimer loop guarded by a slot semaphore (eliminates N-way idle polling storm
	// while still dispatching up to `slots` concurrent jobs in parallel, with micro-batching #589).
	const maxClaimBatch = 4
	slotSem := make(chan struct{}, slots)
	releaseSlots := func(n int) {
		for i := 0; i < n; i++ {
			<-slotSem
		}
	}
	var wg sync.WaitGroup
	backoff := 500 * time.Millisecond

claimLoop:
	for {
		select {
		case <-ctx.Done():
			break claimLoop
		case slotSem <- struct{}{}:
		}

		// Reserve up to min(4, freeSlots) non-blockingly so multi-slot workers fill bursts in 1 RTT (#589).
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
		})
		if err != nil {
			releaseSlots(reserved)
			if ctx.Err() != nil {
				break claimLoop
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
		}

		if claimResp.WorkerStatus == "draining" || claimResp.WorkerStatus == "quarantined" || claimResp.WorkerStatus == "revoked" {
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
			// Guard against tight HTTP spin loops when Arena returns immediately (e.g. saturated active_slots drift).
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
					// Defensive: lazily acquire a slot if an upstream returned more jobs than reserved,
					// so the claimer loop can never deadlock even if len(claimedJobs) > cap(slotSem).
					slotSem <- struct{}{}
				}
				defer func() {
					<-slotSem
				}()
				// Detached from SIGTERM ctx (capped by job.HardDeadlineAt inside Execute) so in-flight work finishes cleanly.
				jobRunner.Execute(context.Background(), job)
			}()
		}
	}

	log.Printf("Shutdown signal received — draining in-flight job(s) and background tasks cleanly...")
	wg.Wait()
	bgWg.Wait()
	log.Printf("All in-flight jobs finished cleanly. Exiting.")
	return nil
}

func runPrewarmPass(ctx context.Context, cli *client.MultiArenaClient, store *cas.Store, statusVal *atomic.Value) {
	if s, ok := statusVal.Load().(string); ok && (s == "draining" || s == "quarantined" || s == "revoked") {
		return
	}
	prewarmCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()

	resp, err := cli.FetchPrewarmTargets(prewarmCtx)
	if err != nil {
		if ctx.Err() == nil {
			log.Printf("[prewarm] fetch targets skipped: %v", err)
		}
		return
	}
	warmedNow := 0
	blobsFetched := 0
	const maxChunksPerProblem = 16

	for _, target := range resp.Targets {
		if ctx.Err() != nil {
			return
		}
		if !cas.ValidHash(target.ManifestSha256) || len(target.OrderedHashes) == 0 {
			continue
		}
		for chunk := 0; chunk < maxChunksPerProblem; chunk++ {
			bitset, allPresent := store.EncodeHaveBitset(target.OrderedHashes)
			if allPresent {
				store.MarkWarmManifest(target.ManifestSha256)
				if chunk > 0 {
					warmedNow++
				}
				break
			}
			b64 := base64.StdEncoding.EncodeToString(bitset)
			body, enc, status, err := cli.FetchManifestPack(prewarmCtx, target.ContestID, target.ManifestSha256, b64)
			if err != nil {
				log.Printf("[prewarm] problem %s manifest pack error: %v", target.Letter, err)
				break
			}
			if status == 204 {
				// Verify local completeness before marking warm.
				if _, verified := store.EncodeHaveBitset(target.OrderedHashes); verified {
					store.MarkWarmManifest(target.ManifestSha256)
					if chunk > 0 {
						warmedNow++
					}
				}
				break
			}
			if len(body) == 0 {
				break
			}
			n, unpackErr := store.UnpackBatch(body, enc)
			if unpackErr != nil {
				log.Printf("[prewarm] problem %s unpack error: %v", target.Letter, unpackErr)
				break
			}
			blobsFetched += n
			if n == 0 {
				break
			}
			if _, nowComplete := store.EncodeHaveBitset(target.OrderedHashes); nowComplete {
				store.MarkWarmManifest(target.ManifestSha256)
				warmedNow++
				break
			}
		}
	}
	if warmedNow > 0 || blobsFetched > 0 {
		log.Printf("[prewarm] warmed %d problem manifest(s), synced %d missing CAS blob(s)", warmedNow, blobsFetched)
	}
}

func runDoctor(args []string) error {
	fs := flag.NewFlagSet("doctor", flag.ExitOnError)
	casDirFlag := fs.String("cas-dir", envStrOrDefault("PXL_CAS_DIR", defaultCasDir()), "Local CAS directory to verify")
	jsonFlag := fs.Bool("json", false, "Emit machine-readable JSON output")
	if err := fs.Parse(args); err != nil {
		return err
	}

	rep := doctor.Run(*casDirFlag)
	if *jsonFlag {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(rep); err != nil {
			return err
		}
		if !rep.Ready {
			return fmt.Errorf("one or more required worker prerequisites failed")
		}
		return nil
	}

	fmt.Printf("pxl-worker %s doctor (%s/%s, %d CPUs)\n", version, rep.OS, rep.Arch, rep.CPUs)
	for _, c := range rep.Checks {
		badge := "OK  "
		switch c.Status {
		case "warn":
			badge = "WARN"
		case "fail":
			badge = "FAIL"
		}
		fmt.Printf("  [%s] %-12s %s\n", badge, c.Name, c.Detail)
	}
	if !rep.Ready {
		return fmt.Errorf("one or more required worker prerequisites failed")
	}
	return nil
}

func runCasProxy(args []string) error {
	fs := flag.NewFlagSet("cas-proxy", flag.ExitOnError)
	upstreamFlag := fs.String("upstream", os.Getenv("PXL_UPSTREAM"), "Upstream Arena/Judge Portal HTTPS base URL")
	listenFlag := fs.String("listen", envStrOrDefault("PXL_CAS_PROXY_LISTEN", "0.0.0.0:8090"), "LAN listen address")
	casDirFlag := fs.String("cas-dir", envStrOrDefault("PXL_CAS_DIR", defaultCasDir()+"-proxy"), "Local NVMe CAS cache directory")
	casMaxGbFlag := fs.Int("cas-max-gb", envIntOrDefault("PXL_CAS_MAX_GB", 16), "Maximum local CAS cache quota in GiB")
	if err := fs.Parse(args); err != nil {
		return err
	}

	upstream := strings.TrimSpace(*upstreamFlag)
	if upstream == "" {
		return fmt.Errorf("--upstream (or PXL_UPSTREAM) is required")
	}
	maxBytes := int64(*casMaxGbFlag) * 1024 * 1024 * 1024
	store, err := cas.Open(*casDirFlag, maxBytes)
	if err != nil {
		return fmt.Errorf("open CAS store: %w", err)
	}

	sigCtx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	// Keep proxyCtx alive while srv.Shutdown drains active LAN transfers, canceling it only afterwards.
	proxyCtx, proxyCancel := context.WithCancel(context.Background())
	defer proxyCancel()

	proxy, err := casproxy.New(proxyCtx, upstream, store)
	if err != nil {
		return err
	}

	srv := &http.Server{
		Addr:              *listenFlag,
		Handler:           proxy.Handler(),
		ReadHeaderTimeout: 15 * time.Second,
		ReadTimeout:       60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	// Background LRU disk quota enforcement so the LAN NVMe cache stays bounded across seasons.
	var bgWg sync.WaitGroup
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		ticker := time.NewTicker(15 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-sigCtx.Done():
				return
			case <-ticker.C:
				if removed, err := store.PruneLRU(); err == nil && removed > 0 {
					log.Printf("[cas-proxy] LRU pruned %d old object(s)", removed)
				}
			}
		}
	}()

	errCh := make(chan error, 1)
	go func() {
		log.Printf("[cas-proxy] listening on %s -> upstream %s (cas=%s, quota=%d GiB)",
			*listenFlag, upstream, *casDirFlag, *casMaxGbFlag)
		if serveErr := srv.ListenAndServe(); serveErr != nil && serveErr != http.ErrServerClosed {
			errCh <- serveErr
		}
		close(errCh)
	}()

	select {
	case serveErr := <-errCh:
		stop()
		proxyCancel()
		bgWg.Wait()
		return serveErr
	case <-sigCtx.Done():
		log.Printf("[cas-proxy] shutdown signal received — draining active LAN transfers...")
		shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutCtx)
		proxyCancel()
		bgWg.Wait()
		return nil
	}
}
func runClusterSync(args []string) error {
	fs := flag.NewFlagSet("cluster-sync", flag.ExitOnError)
	primaryFlag := fs.String("primary", os.Getenv("PXL_PRIMARY_URL"), "Primary Cloud Arena HTTPS base URL")
	localFlag := fs.String("local", envStrOrDefault("PXL_LOCAL_URL", "http://127.0.0.1:3000"), "Local LAN Arena base URL")
	contestFlag := fs.String("contest-id", os.Getenv("PXL_CONTEST_ID"), "Contest UUID to synchronize")
	primaryTokenFlag := fs.String("token", os.Getenv("PXL_NODE_TOKEN"), "Primary peer node bearer token (prefer PXL_NODE_TOKEN env var)")
	localTokenFlag := fs.String("local-token", os.Getenv("PXL_LOCAL_NODE_TOKEN"), "Optional separate bearer token for local LAN Arena (defaults to --token)")
	activeMsFlag := fs.Int("active-ms", envIntOrDefault("PXL_SYNC_ACTIVE_MS", 500), "Active sync interval in milliseconds")
	idleMsFlag := fs.Int("idle-ms", envIntOrDefault("PXL_SYNC_IDLE_MS", 3000), "Idle sync interval in milliseconds")
	merkleSecFlag := fs.Int("merkle-sec", envIntOrDefault("PXL_SYNC_MERKLE_SEC", 60), "Merkle anti-entropy check interval in seconds")
	healthListenFlag := fs.String("health-listen", envStrOrDefault("PXL_SYNC_HEALTH_LISTEN", "127.0.0.1:8095"), "Health/metrics HTTP listen address (empty to disable)")
	allowInsecurePrimary := fs.Bool("allow-insecure-primary", os.Getenv("PXL_SYNC_ALLOW_INSECURE_PRIMARY") == "1", "Allow plaintext http:// for non-loopback primary URLs (local lab/testing only)")
	if err := fs.Parse(args); err != nil {
		return err
	}

	syncer, err := clustersync.New(clustersync.Config{
		PrimaryURL:           *primaryFlag,
		LocalURL:             *localFlag,
		ContestID:            *contestFlag,
		PrimaryToken:         *primaryTokenFlag,
		LocalToken:           *localTokenFlag,
		AllowInsecurePrimary: *allowInsecurePrimary,
		ActiveInterval:       time.Duration(*activeMsFlag) * time.Millisecond,
		IdleInterval:         time.Duration(*idleMsFlag) * time.Millisecond,
		MerkleInterval:       time.Duration(*merkleSecFlag) * time.Second,
	})
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	var healthSrv *http.Server
	if addr := strings.TrimSpace(*healthListenFlag); addr != "" {
		ln, err := net.Listen("tcp", addr)
		if err != nil {
			return fmt.Errorf("listen health endpoint %s: %w", addr, err)
		}
		healthSrv = &http.Server{
			Handler:           syncer.HealthHandler(),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       10 * time.Second,
			IdleTimeout:       60 * time.Second,
		}
		go func() {
			log.Printf("[cluster-sync] health endpoint listening on http://%s/healthz", ln.Addr().String())
			if err := healthSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
				log.Printf("[cluster-sync] health server error: %v", err)
			}
		}()
	}

	runErr := syncer.Run(ctx)
	if healthSrv != nil {
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = healthSrv.Shutdown(shutCtx)
	}
	return runErr
}

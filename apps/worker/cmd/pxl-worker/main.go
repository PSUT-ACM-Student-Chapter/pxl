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
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/coordinator"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/doctor"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/loadtest"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/peercas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/runner"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sandbox"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sserelay"
)

const version = "0.5.0"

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
	case "sse-relay":
		if err := runSSERelay(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker sse-relay: %v", err)
		}
	case "coordinator":
		if err := runCoordinator(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker coordinator: %v", err)
		}
	case "loadtest":
		if err := runLoadtest(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker loadtest: %v", err)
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
	fmt.Println("  PXL_WORKER_TOKEN=... pxl-worker join --arenas <url1,url2> [--name <name>] [--pool reference|official|ide|emergency] [--slots N] [--cas-dir /var/lib/pxl-cas] [--cas-max-gb 4] [--isolation auto|isolate|process] [--peer-site <lan-site>] [--peer-listen 0.0.0.0:8092 --peer-advertise http://<lan-ip>:8092]")
	fmt.Println("  pxl-worker cas-proxy --upstream <url> [--listen 0.0.0.0:8090] [--cas-dir /var/lib/pxl-cas-proxy] [--cas-max-gb 16]")
	fmt.Println("  PXL_NODE_TOKEN=... pxl-worker cluster-sync --primary <url> --local <url> --contest-id <uuid> [--health-listen 127.0.0.1:8095]")
	fmt.Println("  PXL_PROJECTOR_KEY=... pxl-worker sse-relay --upstream <url> --slug <contest-slug> [--listen 0.0.0.0:8096] [--max-clients 10000]")
	fmt.Println("  PXL_COORDINATOR_SECRET=... pxl-worker coordinator [--arena <url>] [--listen 127.0.0.1:8097] [--max-queue 10000] [--grace-sec 7]")
	fmt.Println("  pxl-worker loadtest --url <staging-url> --slug <contest-slug> [--teams 300] [--duration 60s] [--submits-per-min 180] [--ide-runs-per-min 100]")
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
	peerSiteFlag := fs.String("peer-site", strings.TrimSpace(os.Getenv("PXL_PEER_SITE")), "Optional LAN site tag for P2P CAS discovery (e.g. psut-lab-a). Omit on cloud VPS / remote workers so they never dial unreachable campus LAN IPs")
	peerListenFlag := fs.String("peer-listen", strings.TrimSpace(os.Getenv("PXL_PEER_LISTEN")), "Optional LAN listen address to serve cached CAS blobs to trusted peer workers (e.g. 0.0.0.0:8092)")
	peerAdvertiseFlag := fs.String("peer-advertise", strings.TrimSpace(os.Getenv("PXL_PEER_ADVERTISE")), "Optional LAN URL advertised to peer workers (e.g. http://192.168.1.24:8092)")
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

	peerAdvertise := strings.TrimSpace(*peerAdvertiseFlag)
	peerListen := strings.TrimSpace(*peerListenFlag)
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
	peerSiteRaw := strings.TrimSpace(*peerSiteFlag)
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
		PeerURL:       peerAdvertise,
		PeerSite:      peerSite,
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

	// Leaderless LAN P2P CAS client pool + optional read-only LAN server (non-IDE workers with an active LAN site only).
	// Cloud VPS and remote home workers omit --peer-site/--peer-listen so peerPool stays nil with zero wasted LAN dials.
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
			}
		})
	}
	if regResp.Worker.Pool != "ide" && peerSite != "" {
		peerPool = peercas.NewPool(peerAdvertise, peerTokens)
		applyPeerDiscovery(peerPool, regResp.Peers, regResp.PeerAuthTokens)
		defer peerPool.CloseIdleConnections()

		if peerListen != "" {
			ln, err := net.Listen("tcp", peerListen)
			if err != nil {
				return fmt.Errorf("listen P2P CAS server on %s: %w", peerListen, err)
			}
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
	}

	jobRunner := runner.New(cli, store, eng, effectiveScale, slots)
	if peerPool != nil {
		jobRunner.SetPeerPool(peerPool)
	}

	var workerStatus atomic.Value
	workerStatus.Store(regResp.Worker.Status)
	var bgWg sync.WaitGroup

	// Background CAS pre-warming: downloads missing contest testcases via LAN P2P peers first,
	// falling back to compact bitset packfiles from cas-proxy/Arena (#591).
	bgWg.Add(1)
	go func() {
		defer bgWg.Done()
		runPrewarmPass(ctx, cli, store, peerPool, peerAdvertise, peerSite, &peerStopped, &workerStatus)
		ticker := time.NewTicker(90 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runPrewarmPass(ctx, cli, store, peerPool, peerAdvertise, peerSite, &peerStopped, &workerStatus)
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
	stopPeerServer()
	wg.Wait()
	bgWg.Wait()
	log.Printf("All in-flight jobs finished cleanly. Exiting.")
	return nil
}

func applyPeerDiscovery(pool *peercas.Pool, peers []client.PeerInfo, tokens *client.PeerAuthTokens) {
	if pool == nil {
		return
	}
	urls := make([]string, 0, len(peers))
	for _, p := range peers {
		if p.PeerURL != "" {
			urls = append(urls, p.PeerURL)
		}
	}
	cur, prev := "", ""
	if tokens != nil {
		cur = tokens.Current
		prev = tokens.Previous
	}
	pool.Update(urls, cur, prev)
}

func runPrewarmPass(ctx context.Context, cli *client.MultiArenaClient, store *cas.Store, peerPool *peercas.Pool, peerAdvertise, peerSite string, peerStopped *atomic.Bool, statusVal *atomic.Value) {
	isBlocked := func() bool {
		s, _ := statusVal.Load().(string)
		return s == "draining" || s == "quarantined" || s == "revoked"
	}
	if isBlocked() {
		return
	}
	prewarmCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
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
		return
	}
	// Re-check status AFTER HTTP return so concurrent quarantine/revocation cannot have its cleared tokens re-hydrated.
	if isBlocked() || (peerStopped != nil && peerStopped.Load()) {
		return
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

	warmedNow := 0
	blobsFetched := 0
	peerBlobsFetched := 0
	const maxChunksPerProblem = 16

	for _, target := range resp.Targets {
		if ctx.Err() != nil {
			return
		}
		if !cas.ValidHash(target.ManifestSha256) || len(target.OrderedHashes) == 0 {
			continue
		}
		// Try leaderless LAN P2P peers first to offload the primary VPS (#591).
		if peerPool != nil {
			if missing := store.Missing(target.OrderedHashes); len(missing) > 0 {
				if n, _ := peerPool.FetchMissing(prewarmCtx, store, missing); n > 0 {
					peerBlobsFetched += n
					if _, nowComplete := store.EncodeHaveBitset(target.OrderedHashes); nowComplete {
						store.MarkWarmManifest(target.ManifestSha256)
						warmedNow++
						continue
					}
				}
			}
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
				// Verify local completeness before marking warm.
				if _, verified := store.EncodeHaveBitset(target.OrderedHashes); verified {
					store.MarkWarmManifest(target.ManifestSha256)
					if chunk > 0 {
						warmedNow++
					}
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
				break
			}
		}
	}
	if warmedNow > 0 || blobsFetched > 0 || peerBlobsFetched > 0 {
		log.Printf("[prewarm] warmed %d problem manifest(s), synced %d blob(s) from LAN peers + %d from Arena", warmedNow, peerBlobsFetched, blobsFetched)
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

func runSSERelay(args []string) error {
	fs := flag.NewFlagSet("sse-relay", flag.ExitOnError)
	upstreamFlag := fs.String("upstream", os.Getenv("PXL_UPSTREAM"), "Upstream Arena HTTPS base URL")
	slugFlag := fs.String("slug", os.Getenv("PXL_CONTEST_SLUG"), "Contest slug to relay public spectator events for")
	keyFlag := fs.String("projector-key", os.Getenv("PXL_PROJECTOR_KEY"), "Contest projector key (prefer PXL_PROJECTOR_KEY env var)")
	listenFlag := fs.String("listen", envStrOrDefault("PXL_SSE_RELAY_LISTEN", "0.0.0.0:8096"), "HTTP listen address for public spectator SSE & scoreboard cache")
	maxClientsFlag := fs.Int("max-clients", envIntOrDefault("PXL_SSE_RELAY_MAX_CLIENTS", 10000), "Maximum concurrent downstream spectator SSE streams")
	corsFlag := fs.String("cors-origin", envStrOrDefault("PXL_SSE_RELAY_CORS_ORIGIN", "*"), "Access-Control-Allow-Origin header value")
	cacheSecFlag := fs.Int("scoreboard-cache-sec", envIntOrDefault("PXL_SSE_RELAY_SCOREBOARD_CACHE_SEC", 3), "RAM cache TTL in seconds for public scoreboard snapshots")
	allowInsecure := fs.Bool("allow-insecure-upstream", os.Getenv("PXL_SSE_RELAY_ALLOW_INSECURE_UPSTREAM") == "1", "Allow plaintext http:// for non-loopback upstream URLs (local lab/testing only)")
	if err := fs.Parse(args); err != nil {
		return err
	}

	relay, err := sserelay.New(sserelay.Config{
		UpstreamURL:           *upstreamFlag,
		ContestSlug:           *slugFlag,
		ProjectorKey:          *keyFlag,
		ListenAddr:            *listenFlag,
		MaxClients:            *maxClientsFlag,
		CorsOrigin:            *corsFlag,
		ScoreboardCacheTTL:    time.Duration(*cacheSecFlag) * time.Second,
		AllowInsecureUpstream: *allowInsecure,
	})
	if err != nil {
		return err
	}
	defer relay.CloseIdleConnections()

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	ln, err := net.Listen("tcp", relay.ListenAddr())
	if err != nil {
		return fmt.Errorf("listen %s: %w", relay.ListenAddr(), err)
	}

	srv := &http.Server{
		Handler:           relay.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       120 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return ctx },
	}

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		relay.RunUpstreamLoop(ctx)
	}()

	errCh := make(chan error, 1)
	go func() {
		log.Printf("[sse-relay] listening on http://%s for contest %q (upstream=%s, maxClients=%d)",
			ln.Addr().String(), *slugFlag, *upstreamFlag, *maxClientsFlag)
		if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case serveErr := <-errCh:
		stop()
		wg.Wait()
		return serveErr
	case <-ctx.Done():
		log.Printf("[sse-relay] shutdown signal received — closing spectator streams...")
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutCtx)
		wg.Wait()
		return nil
	}
}

func runCoordinator(args []string) error {
	fs := flag.NewFlagSet("coordinator", flag.ExitOnError)
	listenFlag := fs.String("listen", envStrOrDefault("PXL_COORDINATOR_LISTEN", "127.0.0.1:8097"), "HTTP/2 + HTTP/1.1 listen address")
	arenaFlag := fs.String("arena", strings.TrimSpace(os.Getenv("PXL_ARENA_URL")), "Optional Arena base URL for sliding-window pending job recovery")
	secretFlag := fs.String("secret", strings.TrimSpace(os.Getenv("PXL_COORDINATOR_SECRET")), "Shared secret (prefer PXL_COORDINATOR_SECRET env var)")
	maxQueueFlag := fs.Int("max-queue", envIntOrDefault("PXL_COORDINATOR_MAX_QUEUE", coordinator.DefaultMaxQueueSize), "Hard in-memory metadata ticket cap")
	graceSecFlag := fs.Int("grace-sec", envIntOrDefault("PXL_COORDINATOR_GRACE_SEC", 7), "Startup reconciliation grace window in seconds (5-10s recommended)")
	leaseSecFlag := fs.Int("lease-sec", envIntOrDefault("PXL_COORDINATOR_LEASE_SEC", 15), "Worker lease TTL in seconds")
	if err := fs.Parse(args); err != nil {
		return err
	}

	secret := strings.TrimSpace(*secretFlag)
	if len(secret) < 16 {
		return fmt.Errorf("PXL_COORDINATOR_SECRET (or --secret) must be at least 16 characters")
	}
	arenaURL, err := coordinator.ValidateArenaURL(*arenaFlag)
	if err != nil {
		return fmt.Errorf("invalid --arena / PXL_ARENA_URL: %w", err)
	}
	graceSec := *graceSecFlag
	if graceSec < 0 {
		graceSec = 0
	}
	if graceSec > 30 {
		graceSec = 30
	}

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	var srv *coordinator.Server
	refillCh := make(chan struct{}, 1)
	var onRefill func()
	if arenaURL != "" {
		onRefill = func() {
			select {
			case refillCh <- struct{}{}:
			default:
			}
		}
	}

	broker := coordinator.NewBroker(coordinator.Config{
		MaxQueueSize:   *maxQueueFlag,
		GraceWindow:    time.Duration(graceSec) * time.Second,
		LeaseTTL:       time.Duration(*leaseSecFlag) * time.Second,
		OnRefillNeeded: onRefill,
	})
	defer broker.Close()

	srv = coordinator.NewServer(broker, secret, arenaURL)

	ln, err := net.Listen("tcp", strings.TrimSpace(*listenFlag))
	if err != nil {
		return fmt.Errorf("listen %s: %w", *listenFlag, err)
	}

	// Enable both HTTP/1.1 and unencrypted HTTP/2 (h2c) for multiplexed <1ms dispatch inside Docker/LAN.
	var protocols http.Protocols
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)

	httpSrv := &http.Server{
		Handler:           srv,
		Protocols:         &protocols,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       120 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return ctx },
	}

	// Startup sliding-window recovery (bounded <=500 IDs/page) + reactive low-water refill loop.
	var bgWg sync.WaitGroup
	if arenaURL != "" {
		bgWg.Add(1)
		go func() {
			defer bgWg.Done()
			if _, err := srv.RefillFromArena(ctx, true); err != nil && ctx.Err() == nil {
				log.Printf("[coordinator] initial sliding-window recovery skipped/failed: %v", err)
			}
			for {
				select {
				case <-ctx.Done():
					return
				case <-refillCh:
					if _, err := srv.RefillFromArena(ctx, false); err != nil && ctx.Err() == nil {
						log.Printf("[coordinator] sliding-window refill error: %v", err)
					}
				}
			}
		}()
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("[coordinator] listening on http://%s (maxQueue=%d, grace=%ds, arenaRecovery=%v)",
			ln.Addr().String(), *maxQueueFlag, graceSec, arenaURL != "")
		if err := httpSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case serveErr := <-errCh:
		stop()
		bgWg.Wait()
		return serveErr
	case <-ctx.Done():
		log.Printf("[coordinator] shutdown signal received — draining HTTP server...")
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutCtx)
		bgWg.Wait()
		return nil
	}
}

func runLoadtest(args []string) error {
	fs := flag.NewFlagSet("loadtest", flag.ExitOnError)
	urlFlag := fs.String("url", "", "Staging Arena or Slim LAN base URL (never point at production!)")
	slugFlag := fs.String("slug", "", "Target ICPC contest slug")
	teamsFlag := fs.Int("teams", 300, "Number of concurrent virtual teams to simulate")
	durationFlag := fs.Duration("duration", 60*time.Second, "Total stress-test duration")
	pollFlag := fs.Duration("poll-interval", 10*time.Second, "ETag polling interval per team")
	submitsFlag := fs.Int("submits-per-min", 180, "Global submission burst rate per minute across all teams")
	ideRunsFlag := fs.Int("ide-runs-per-min", 100, "Global IDE sample-run burst rate per minute across all teams")
	prefixFlag := fs.String("username-prefix", "team", "Team username prefix (e.g. team -> team001..team300)")
	passwordFlag := fs.String("password", os.Getenv("PXL_LOADTEST_PASSWORD"), "Shared staging team password (or set PXL_LOADTEST_PASSWORD)")
	tokensFileFlag := fs.String("tokens-file", "", "Optional newline-separated Bearer tokens file (skips /login)")
	problemFlag := fs.String("problem-id", "", "Optional problem UUID for submissions (auto-discovered from /state if empty)")
	fetchPDFFlag := fs.Bool("fetch-pdf", true, "Download kickoff statement/problemset PDF once per team")
	hiddenFracFlag := fs.Float64("hidden-tab-fraction", 0.25, "Fraction of teams simulating hidden-tab SSE pause/resume (0..1)")
	jsonFlag := fs.Bool("json", false, "Emit machine-readable JSON report")
	if err := fs.Parse(args); err != nil {
		return err
	}

	var tokens []string
	if strings.TrimSpace(*tokensFileFlag) != "" {
		raw, err := os.ReadFile(strings.TrimSpace(*tokensFileFlag))
		if err != nil {
			return fmt.Errorf("read tokens-file: %w", err)
		}
		for _, line := range strings.Split(string(raw), "\n") {
			if tok := strings.TrimSpace(line); tok != "" && !strings.HasPrefix(tok, "#") {
				tokens = append(tokens, tok)
			}
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	rep, err := loadtest.Run(ctx, loadtest.Config{
		BaseURL:           *urlFlag,
		Slug:              *slugFlag,
		Teams:             *teamsFlag,
		Duration:          *durationFlag,
		PollInterval:      *pollFlag,
		SubmitsPerMin:     *submitsFlag,
		IdeRunsPerMin:     *ideRunsFlag,
		UsernamePrefix:    *prefixFlag,
		Password:          *passwordFlag,
		Tokens:            tokens,
		SubmitProblemID:   *problemFlag,
		FetchPDF:          *fetchPDFFlag,
		HiddenTabFraction: *hiddenFracFlag,
	})
	if err != nil {
		return err
	}
	if *jsonFlag {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(rep)
	}
	fmt.Print(rep.FormatSummary())
	if rep.TotalErrors > 0 {
		return fmt.Errorf("loadtest finished with %d HTTP/network errors", rep.TotalErrors)
	}
	return nil
}

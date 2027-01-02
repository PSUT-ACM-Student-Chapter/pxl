package main

import (
	"context"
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
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/calibrate"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/casproxy"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/clustersync"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/coordinator"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/doctor"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/loadtest"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/localui"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/peercas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sserelay"
)

const version = "0.5.0"

func main() {
	// Zero-config launch: double-clicking pxl-worker(.exe) with no CLI args opens the
	// loopback-only Local Web UI at http://127.0.0.1:8091 (#731).
	if len(os.Args) < 2 {
		if err := runUI(nil); err != nil {
			log.Fatalf("pxl-worker ui: %v", err)
		}
		return
	}

	switch os.Args[1] {
	case "ui":
		if err := runUI(os.Args[2:]); err != nil {
			log.Fatalf("pxl-worker ui: %v", err)
		}
	case "version", "--version", "-v":
		fmt.Printf("pxl-worker %s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
	case "help", "--help", "-h":
		printUsage()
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
	fmt.Println("  pxl-worker [ui] [--listen 127.0.0.1:8091] [--env-file pxl-worker.env] [--no-browser]")
	fmt.Println("  PXL_WORKER_TOKEN=... pxl-worker join --arenas <url1,url2> [--name <name>] [--pool reference|official|ide|emergency] [--slots N] [--cas-dir /var/lib/pxl-cas] [--cas-max-gb 4] [--isolation auto|isolate|process] [--ui-listen 127.0.0.1:8091] [--peer-site <lan-site>] [--peer-listen 0.0.0.0:8092 --peer-advertise http://<lan-ip>:8092]")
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
	poolFlag := fs.String("pool", envStrOrDefault("PXL_WORKER_POOL", "official"), "Worker pool: reference, official, ide, or emergency")
	slotsFlag := fs.Int("slots", envIntOrDefault("PXL_WORKER_SLOTS", max(1, runtime.NumCPU()/2)), "Number of concurrent judging slots")
	casDirFlag := fs.String("cas-dir", envStrOrDefault("PXL_CAS_DIR", defaultCasDir()), "Local immutable CAS directory")
	casMaxGbFlag := fs.Int("cas-max-gb", envIntOrDefault("PXL_CAS_MAX_GB", 4), "Maximum local CAS disk quota in GiB")
	isoFlag := fs.String("isolation", envStrOrDefault("PXL_ISOLATION", "auto"), "Sandbox isolation mode: auto, isolate, or process")
	boxIDOffsetFlag := fs.Int("box-id-offset", envIntOrDefault("PXL_BOX_ID_OFFSET", 0), "Starting isolate box-id offset (set distinct offsets when running multiple workers on one host)")
	peerSiteFlag := fs.String("peer-site", strings.TrimSpace(os.Getenv("PXL_PEER_SITE")), "Optional LAN site tag for P2P CAS discovery (e.g. psut-lab-a). Omit on cloud VPS / remote workers so they never dial unreachable campus LAN IPs")
	peerListenFlag := fs.String("peer-listen", strings.TrimSpace(os.Getenv("PXL_PEER_LISTEN")), "Optional LAN listen address to serve cached CAS blobs to trusted peer workers (e.g. 0.0.0.0:8092)")
	peerAdvertiseFlag := fs.String("peer-advertise", strings.TrimSpace(os.Getenv("PXL_PEER_ADVERTISE")), "Optional LAN URL advertised to peer workers (e.g. http://192.168.1.24:8092)")
	uiListenFlag := fs.String("ui-listen", strings.TrimSpace(os.Getenv("PXL_UI_LISTEN")), "Optional loopback address for Local Web UI dashboard (e.g. 127.0.0.1:8091)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *boxIDOffsetFlag > 0 {
		_ = os.Setenv("PXL_BOX_ID_OFFSET", strconv.Itoa(*boxIDOffsetFlag))
	}
	// Remove worker token from process env immediately after loading into memory so child
	// processes can never inherit it via /proc/self/environ or process_dev mode.
	_ = os.Unsetenv("PXL_WORKER_TOKEN")

	cfg := localui.WorkerConfig{
		Arenas:        *arenasFlag,
		Token:         *tokenFlag,
		HasToken:      strings.TrimSpace(*tokenFlag) != "",
		Name:          *nameFlag,
		Pool:          *poolFlag,
		Slots:         *slotsFlag,
		CasDir:        *casDirFlag,
		CasMaxGB:      *casMaxGbFlag,
		Isolation:     *isoFlag,
		PeerSite:      *peerSiteFlag,
		PeerListen:    *peerListenFlag,
		PeerAdvertise: *peerAdvertiseFlag,
	}

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	var state *localui.RuntimeState
	var rewarmCh chan struct{}
	if strings.TrimSpace(*uiListenFlag) != "" {
		if err := localui.ValidateLoopbackAddr(*uiListenFlag); err != nil {
			return err
		}
		state = localui.NewRuntimeState(version, "", cfg)
		rewarmCh = make(chan struct{}, 1)
		go func() {
			rep := doctor.Run(cfg.CasDir)
			state.SetDoctor(&rep)
		}()
		uiSrv := localui.NewServer(state, localui.Controls{
			TriggerRewarm: func() {
				select {
				case rewarmCh <- struct{}{}:
				default:
				}
			},
			SetLocalPaused: func(paused bool) { state.SetLocalPaused(paused) },
			RunDoctor: func(casDir string) *doctor.Report {
				rep := doctor.Run(casDir)
				return &rep
			},
		})
		ln, err := net.Listen("tcp", *uiListenFlag)
		if err != nil {
			return fmt.Errorf("listen local UI on %s: %w", *uiListenFlag, err)
		}
		srv := &http.Server{
			Handler:           uiSrv.Handler(),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       20 * time.Second,
			WriteTimeout:      30 * time.Second,
			IdleTimeout:       60 * time.Second,
		}
		log.Printf("[ui] local status dashboard listening at http://%s (loopback-only)", ln.Addr().String())
		go func() {
			if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
				log.Printf("[ui] server error: %v", err)
			}
		}()
		defer func() {
			shutCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			_ = srv.Shutdown(shutCtx)
			cancel()
		}()
	}

	return runWorkerSession(ctx, cfg, state, rewarmCh)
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
	manifestFlag := fs.String("manifest", "", "Optional .lab-manifest.json exported from Arena Admin Studio (sets url, slug, tokens, problem, telemetry)")
	tokensFileFlag := fs.String("tokens-file", "", "Optional newline-separated Bearer tokens file (skips /login)")
	problemFlag := fs.String("problem-id", "", "Optional problem UUID for submissions (auto-discovered from /state if empty)")
	fetchPDFFlag := fs.Bool("fetch-pdf", true, "Download kickoff statement/problemset PDF once per team")
	hiddenFracFlag := fs.Float64("hidden-tab-fraction", 0.25, "Fraction of teams simulating hidden-tab SSE pause/resume (0..1)")
	reportURLFlag := fs.String("report-url", strings.TrimSpace(os.Getenv("PXL_LOADTEST_REPORT_URL")), "Optional staging Arena telemetry bridge URL (/api/icpc/<slug>/loadtest/telemetry)")
	runTokenFlag := fs.String("run-token", strings.TrimSpace(os.Getenv("PXL_LOADTEST_RUN_TOKEN")), "Optional Bearer token for --report-url (prefer PXL_LOADTEST_RUN_TOKEN env var)")
	jsonFlag := fs.Bool("json", false, "Emit machine-readable JSON report")
	if err := fs.Parse(args); err != nil {
		return err
	}

	var tokens []string
	if strings.TrimSpace(*manifestFlag) != "" {
		raw, err := os.ReadFile(strings.TrimSpace(*manifestFlag))
		if err != nil {
			return fmt.Errorf("read manifest: %w", err)
		}
		var mf struct {
			TargetURL   string `json:"targetUrl"`
			ContestSlug string `json:"contestSlug"`
			ReportURL   string `json:"reportUrl"`
			RunToken    string `json:"runToken"`
			Problems    []struct {
				ID string `json:"id"`
			} `json:"problems"`
			Teams []struct {
				BearerToken string `json:"bearerToken"`
			} `json:"teams"`
		}
		if err := json.Unmarshal(raw, &mf); err != nil {
			return fmt.Errorf("parse manifest: %w", err)
		}
		if strings.TrimSpace(*urlFlag) == "" && mf.TargetURL != "" {
			*urlFlag = mf.TargetURL
		}
		if strings.TrimSpace(*slugFlag) == "" && mf.ContestSlug != "" {
			*slugFlag = mf.ContestSlug
		}
		if strings.TrimSpace(*reportURLFlag) == "" && mf.ReportURL != "" {
			*reportURLFlag = mf.ReportURL
		}
		if strings.TrimSpace(*runTokenFlag) == "" && mf.RunToken != "" {
			*runTokenFlag = mf.RunToken
		}
		if strings.TrimSpace(*problemFlag) == "" && len(mf.Problems) > 0 && mf.Problems[0].ID != "" {
			*problemFlag = mf.Problems[0].ID
		}
		for _, t := range mf.Teams {
			if tok := strings.TrimSpace(t.BearerToken); tok != "" {
				tokens = append(tokens, tok)
			}
		}
	}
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

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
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
		ReportURL:         *reportURLFlag,
		RunToken:          *runTokenFlag,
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

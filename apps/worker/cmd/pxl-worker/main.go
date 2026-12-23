package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/calibrate"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/runner"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/sandbox"
)

const version = "0.2.0"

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

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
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

	// Periodic LRU disk quota cleanup in background.
	go func() {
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

	// Single claimer loop guarded by a slot semaphore (eliminates N-way idle polling storm
	// while still dispatching up to `slots` concurrent jobs in parallel).
	slotSem := make(chan struct{}, slots)
	var wg sync.WaitGroup
	backoff := 500 * time.Millisecond

claimLoop:
	for {
		select {
		case <-ctx.Done():
			break claimLoop
		case slotSem <- struct{}{}:
		}

		claimResp, err := cli.Claim(ctx, client.ClaimRequest{
			WarmProblems: store.WarmManifests(),
			WaitMs:       3500,
		})
		if err != nil {
			<-slotSem
			if ctx.Err() != nil {
				break claimLoop
			}
			log.Printf("[claimer] claim error: %v (retrying in %s)", err, backoff)
			select {
			case <-ctx.Done():
				break claimLoop
			case <-time.After(backoff):
			}
			if backoff < 5*time.Second {
				backoff *= 2
			}
			continue
		}
		backoff = 500 * time.Millisecond

		if claimResp.WorkerStatus == "draining" || claimResp.WorkerStatus == "quarantined" || claimResp.WorkerStatus == "revoked" {
			<-slotSem
			log.Printf("[claimer] worker status=%s, idling 5s", claimResp.WorkerStatus)
			select {
			case <-ctx.Done():
				break claimLoop
			case <-time.After(5 * time.Second):
			}
			continue
		}

		if claimResp.Job == nil {
			<-slotSem
			continue
		}

		job := claimResp.Job
		wg.Add(1)
		go func() {
			defer func() {
				<-slotSem
				wg.Done()
			}()
			// Detached from SIGTERM ctx (capped by job.HardDeadlineAt inside Execute) so in-flight work finishes cleanly.
			jobRunner.Execute(context.Background(), job)
		}()
	}

	log.Printf("Shutdown signal received — draining in-flight job(s) cleanly...")
	wg.Wait()
	log.Printf("All in-flight jobs finished cleanly. Exiting.")
	return nil
}

func defaultCasDir() string {
	if os.Geteuid() == 0 {
		return "/var/lib/pxl-cas"
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "/tmp/pxl-cas"
	}
	return home + "/.pxl-cas"
}

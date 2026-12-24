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
	"strings"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/engine"
	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/toxiproxy"
	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/webui"
)

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(1)
	}
	switch os.Args[1] {
	case "serve":
		runServe(os.Args[2:])
	case "run":
		runHeadless(os.Args[2:])
	case "init-toxiproxy":
		runInitToxiproxy(os.Args[2:])
	case "-h", "--help", "help":
		printUsage()
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n", os.Args[1])
		printUsage()
		os.Exit(1)
	}
}

func printUsage() {
	fmt.Println(`PXL ICPC Lab — Real-Load, Chaos & Multi-Host Test Harness

Usage:
  icpc-lab serve [--manifest .lab-manifest.json] [--listen 127.0.0.1:7070]
  icpc-lab run --manifest .lab-manifest.json [--scenario steady_regional] [--duration 60s] [--report-md report.md]
  icpc-lab init-toxiproxy --toxiproxy http://127.0.0.1:8474 [--arena arena:3000] [--cas cas-proxy:8090]`)
}

func runServe(args []string) {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	manifestPath := fs.String("manifest", ".lab-manifest.json", "Path to .lab-manifest.json")
	listen := fs.String("listen", "127.0.0.1:7070", "HTTP listen address for the Live Web UI")
	_ = fs.Parse(args)

	if host, _, err := net.SplitHostPort(*listen); err == nil {
		ip := net.ParseIP(host)
		if host != "localhost" && (ip == nil || !ip.IsLoopback()) {
			log.Printf("WARNING: listening on non-loopback address %s — lab control API and worker join tokens will be reachable on this network", *listen)
		}
	}

	var m *engine.Manifest
	if _, err := os.Stat(*manifestPath); err == nil {
		loaded, err := engine.LoadManifest(*manifestPath)
		if err != nil {
			log.Fatalf("load manifest %s: %v", *manifestPath, err)
		}
		m = loaded
	} else {
		log.Printf("manifest %s not found yet; UI will start in waiting mode until seeded", *manifestPath)
	}

	eng, err := engine.New(m)
	if err != nil {
		log.Fatalf("init engine: %v", err)
	}
	defer eng.Close()

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	if m == nil {
		go func() {
			ticker := time.NewTicker(2 * time.Second)
			defer ticker.Stop()
			var lastErr string
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					loaded, err := engine.LoadManifest(*manifestPath)
					if err != nil {
						if !os.IsNotExist(err) && err.Error() != lastErr {
							lastErr = err.Error()
							log.Printf("manifest %s load error: %v", *manifestPath, err)
						}
						continue
					}
					if err := eng.SetManifest(loaded); err == nil {
						log.Printf("auto-loaded manifest %s (contest=%s)", *manifestPath, loaded.ContestSlug)
						return
					}
				}
			}
		}()
	}

	httpSrv := &http.Server{
		Addr:              *listen,
		Handler:           webui.NewServer(eng),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shCtx)
	}()

	log.Printf("PXL ICPC Lab Live UI listening on http://%s", strings.Replace(*listen, "0.0.0.0", "127.0.0.1", 1))
	if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("http server error: %v", err)
	}
}

func runHeadless(args []string) {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	manifestPath := fs.String("manifest", ".lab-manifest.json", "Path to .lab-manifest.json")
	scenario := fs.String("scenario", "steady_regional", "Scenario preset: steady_regional, minute_zero_rush, isp_blackout, rogue_worker_drill, push_to_break")
	duration := fs.Duration("duration", 60*time.Second, "Run duration before draining and emitting report")
	drainWait := fs.Duration("drain", 15*time.Second, "Extra wait time after stopping load for in-flight verdicts to finish")
	reportMD := fs.String("report-md", "", "Optional path to write Markdown report")
	reportJSON := fs.String("report-json", "", "Optional path to write JSON report")
	_ = fs.Parse(args)

	m, err := engine.LoadManifest(*manifestPath)
	if err != nil {
		log.Fatalf("load manifest: %v", err)
	}
	eng, err := engine.New(m)
	if err != nil {
		log.Fatalf("init engine: %v", err)
	}
	defer eng.Close()

	ctx, stop := signal.NotifyContext(context.Background(), shutdownSignals()...)
	defer stop()

	if err := eng.ApplyScenario(ctx, *scenario); err != nil {
		log.Fatalf("apply scenario %q: %v", *scenario, err)
	}
	log.Printf("Running scenario %q for %s against %s ...", *scenario, *duration, m.TargetURL)

	timer := time.NewTimer(*duration)
	select {
	case <-ctx.Done():
	case <-timer.C:
	}
	timer.Stop()

	// Stop traffic generators while keeping SSE verdict watchers open during drain!
	eng.StopLoad()
	eng.StopZombie()

	if *drainWait > 0 && ctx.Err() == nil {
		log.Printf("Draining in-flight verdicts for up to %s ...", *drainWait)
		deadline := time.Now().Add(*drainWait)
		for time.Now().Before(deadline) {
			if eng.Snapshot().Stats.PendingCount == 0 {
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
	}

	snap := eng.Snapshot()
	md := engine.RenderMarkdownReport(snap)
	fmt.Println(md)

	if *reportMD != "" {
		if err := os.WriteFile(*reportMD, []byte(md), 0o644); err != nil {
			log.Fatalf("write markdown report: %v", err)
		}
	}
	if *reportJSON != "" {
		raw, err := json.MarshalIndent(snap, "", "  ")
		if err != nil {
			log.Fatalf("marshal json report: %v", err)
		}
		if err := os.WriteFile(*reportJSON, raw, 0o644); err != nil {
			log.Fatalf("write json report: %v", err)
		}
	}

	for _, inv := range snap.Invariants {
		if inv.Status == "fail" {
			log.Fatalf("INVARIANT FAILED: %s — %s", inv.Title, inv.Detail)
		}
	}
}

func runInitToxiproxy(args []string) {
	fs := flag.NewFlagSet("init-toxiproxy", flag.ExitOnError)
	toxiURL := fs.String("toxiproxy", "http://127.0.0.1:8474", "Toxiproxy admin API URL")
	arenaUpstream := fs.String("arena", "arena:3000", "Primary Arena upstream host:port")
	casUpstream := fs.String("cas", "cas-proxy:8090", "LAN CAS proxy upstream host:port")
	_ = fs.Parse(args)

	tc, err := toxiproxy.New(*toxiURL)
	if err != nil {
		log.Fatalf("toxiproxy client: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	proxies := []struct {
		name     string
		listen   string
		upstream string
	}{
		{"cloud_sync", "0.0.0.0:18080", *arenaUpstream},
		{"worker_ingress", "0.0.0.0:18081", *arenaUpstream},
		{"cas_proxy", "0.0.0.0:18082", *casUpstream},
	}
	for _, p := range proxies {
		if err := tc.EnsureProxy(ctx, p.name, p.listen, p.upstream); err != nil {
			log.Fatalf("ensure proxy %s: %v", p.name, err)
		}
		log.Printf("toxiproxy ready: %s (%s -> %s)", p.name, p.listen, p.upstream)
	}
}

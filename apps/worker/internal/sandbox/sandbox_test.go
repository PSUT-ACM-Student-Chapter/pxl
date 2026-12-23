package sandbox

import (
	"context"
	"strings"
	"testing"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
)

func TestCompileAndRunPythonInProcessDev(t *testing.T) {
	store, err := cas.Open(t.TempDir(), 16*1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	eng, err := NewEngine(store, "process", 2)
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}

	ctx := context.Background()
	art, err := eng.Compile(ctx, "python", "a, b = map(int, input().split())\nprint(a + b)\n")
	if err != nil || art.CompileError || art.CacheHit {
		t.Fatalf("Compile python failed: err=%v ce=%v hit=%v out=%s", err, art.CompileError, art.CacheHit, art.CompileOutput)
	}

	// Second compile should hit cache cleanly with 0ms compile overhead.
	art2, err := eng.Compile(ctx, "python", "a, b = map(int, input().split())\nprint(a + b)\n")
	if err != nil || art2.CompileError || !art2.CacheHit || art2.CompileKey != art.CompileKey {
		t.Fatalf("Compile cache hit failed: err=%v hit=%v", err, art2.CacheHit)
	}
	if hits, misses := eng.CompileCacheStats(); hits != 1 || misses != 1 {
		t.Fatalf("unexpected compile cache stats: hits=%d misses=%d", hits, misses)
	}

	res, err := eng.Run(ctx, RunSpec{
		Artifact:      art,
		StdinBytes:    []byte("17 25\n"),
		TimeLimitMs:   2000,
		MemoryLimitMb: 256,
		CPUScaleMilli: 1000,
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if res.Verdict != "OK" || strings.TrimSpace(res.Stdout) != "42" {
		t.Fatalf("unexpected run result: %+v", res)
	}

	// Broken syntax should fail py_compile immediately as CE.
	badArt, err := eng.Compile(ctx, "python", "def broken(:\n  pass\n")
	if err != nil {
		t.Fatalf("bad Compile error: %v", err)
	}
	if !badArt.CompileError {
		t.Fatal("expected syntax error to report CompileError=true")
	}
}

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
	if err != nil || art.CompileError {
		t.Fatalf("Compile python failed: err=%v ce=%v out=%s", err, art.CompileError, art.CompileOutput)
	}

	// Second compile should hit cache cleanly.
	art2, err := eng.Compile(ctx, "python", "a, b = map(int, input().split())\nprint(a + b)\n")
	if err != nil || art2.CompileError || art2.CompileKey != art.CompileKey {
		t.Fatalf("Compile cache hit failed: err=%v", err)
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

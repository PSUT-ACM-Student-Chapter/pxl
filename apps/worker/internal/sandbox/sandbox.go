package sandbox

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/toolchain"
)

const (
	MaxCompileOutputBytes = 20 * 1024
	DefaultOutputCapBytes = 64 * 1024 * 1024 // 64 MiB default OLE cap
	CompileTimeout        = 20 * time.Second
)

// CompiledArtifact holds a cached compiled binary / class dir / pyc ready for execution.
type CompiledArtifact struct {
	Language      string
	CompileKey    string
	Dir           string
	EntryPath     string // ./main (or main.exe on Windows) for cpp, Main for java, main.py for python
	CompileOutput string
	CompileError  bool
	CacheHit      bool
}

// RunSpec configures a single isolated execution.
type RunSpec struct {
	Artifact       *CompiledArtifact
	StdinPath      string // optional CAS file path (hardlinked / mounted read-only)
	StdinBytes     []byte // used when StdinPath is empty (e.g. IDE runs)
	StdoutPath     string // optional host-side file path for zero-copy streaming stdout (never inside /box!)
	TimeLimitMs    int
	MemoryLimitMb  int
	OutputCapBytes int64
	CPUScaleMilli  int
}

// RunResult is the outcome of a single isolated testcase run.
type RunResult struct {
	Verdict   string // OK | TLE | MLE | RTE | OLE
	CPUMs     int
	WallMs    int
	MemoryKb  int
	ExitCode  int
	Stdout    string
	Stderr    string
	Truncated bool
}

type compileLockEntry struct {
	mu   sync.Mutex
	refs int
}

// Engine abstracts Linux ioi/isolate and cross-platform non-root process_dev execution.
type Engine struct {
	casStore      *cas.Store
	mode          string // "linux_isolate" or "process_dev"
	isolatePath   string
	tools         toolchain.Bins
	toolchainHash string
	pchMu         sync.RWMutex
	pchBuildMu    sync.Mutex
	pchIncludeDir string // optional precompiled bits/stdc++.h.gch directory
	javaCDSPath   string // optional pre-baked JVM Class Data Sharing archive

	freeBox chan int

	// Ref-counted per-compileKey singleflight lock map so concurrent slots never race compiling the same key
	// and completed entries are freed cleanly without map-reset races.
	compileMu    sync.Mutex
	compileLocks map[string]*compileLockEntry

	compileHits   atomic.Uint64
	compileMisses atomic.Uint64
}

// NewEngine detects ioi/isolate (when mode == "auto" or "isolate") and prepares a pre-warmed box pool.
func NewEngine(store *cas.Store, requestedMode string, slots int) (*Engine, error) {
	if slots < 1 {
		slots = 1
	}
	isolatePath, _ := exec.LookPath("isolate")
	mode := "process_dev"
	switch strings.ToLower(strings.TrimSpace(requestedMode)) {
	case "isolate", "linux_isolate":
		if isolatePath == "" {
			return nil, errors.New("isolate binary not found in PATH (install ioi/isolate on Linux/WSL2, boot the PXL Live Linux USB, or use --isolation=process)")
		}
		mode = "linux_isolate"
	case "auto", "":
		if isolatePath != "" {
			mode = "linux_isolate"
		}
	case "process", "process_dev":
		mode = "process_dev"
	default:
		return nil, fmt.Errorf("unknown isolation mode %q", requestedMode)
	}

	tools := toolchain.Resolve()
	tcHash := computeToolchainHash(tools)

	pchDir := os.Getenv("PXL_CPP_PCH_DIR")
	if pchDir == "" {
		if info, err := os.Lstat("/opt/pxl-pch/bits/stdc++.h.gch"); err == nil && info.Mode().IsRegular() {
			pchDir = "/opt/pxl-pch"
		} else if store != nil {
			autoDir := filepath.Join(store.RootDir(), "pch", tcHash[:min(12, len(tcHash))])
			if info, err := os.Lstat(filepath.Join(autoDir, "bits", "stdc++.h.gch")); err == nil && info.Mode().IsRegular() && info.Size() > 1024 {
				pchDir = autoDir
			}
		}
	}
	cdsPath := os.Getenv("PXL_JAVA_CDS_ARCHIVE")
	if cdsPath == "" {
		if _, err := os.Stat("/opt/pxl-jvm/pxl.jsa"); err == nil {
			cdsPath = "/opt/pxl-jvm/pxl.jsa"
		}
	}

	boxCount := slots*2 + 2
	e := &Engine{
		casStore:      store,
		mode:          mode,
		isolatePath:   isolatePath,
		tools:         tools,
		toolchainHash: tcHash,
		pchIncludeDir: pchDir,
		javaCDSPath:   cdsPath,
		freeBox:       make(chan int, boxCount),
		compileLocks:  make(map[string]*compileLockEntry),
	}
	boxOffset := 0
	maxOffset := 999 - boxCount
	if maxOffset < 0 {
		maxOffset = 0
	}
	if raw := strings.TrimSpace(os.Getenv("PXL_BOX_ID_OFFSET")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			if v > maxOffset {
				v = maxOffset
			}
			boxOffset = v
		}
	}
	for i := 0; i < boxCount; i++ {
		boxID := boxOffset + i + 1
		if mode == "linux_isolate" {
			// Best-effort cleanup of any stale boxes left behind by an earlier crash.
			_ = exec.Command(isolatePath, "--cg", fmt.Sprintf("--box-id=%d", boxID), "--cleanup").Run()
		}
		e.freeBox <- boxID
	}
	return e, nil
}

func (e *Engine) IsolationMode() string { return e.mode }
func (e *Engine) ToolchainHash() string { return e.toolchainHash }

func (e *Engine) activePchDir() string {
	e.pchMu.RLock()
	d := e.pchIncludeDir
	e.pchMu.RUnlock()
	return d
}

// PCHReady reports whether a precompiled C++ bits/stdc++.h.gch header is active and ready.
func (e *Engine) PCHReady() bool {
	return e.activePchDir() != ""
}

// EnsureCppPCH builds a reusable C++20 bits/stdc++.h.gch precompiled header inside the worker's
// private CAS directory when g++ is available and no PCH is active yet. Never writes into shared /tmp (#731).
func (e *Engine) EnsureCppPCH(ctx context.Context) bool {
	if e.PCHReady() {
		return true
	}
	if e.tools.Gpp == "" || e.casStore == nil {
		return false
	}
	e.pchBuildMu.Lock()
	defer e.pchBuildMu.Unlock()
	if e.PCHReady() {
		return true
	}

	suffix := e.toolchainHash
	if len(suffix) > 12 {
		suffix = suffix[:12]
	}
	pchRoot := filepath.Join(e.casStore.RootDir(), "pch")
	baseDir := filepath.Join(pchRoot, suffix)
	bitsDir := filepath.Join(baseDir, "bits")
	gchPath := filepath.Join(bitsDir, "stdc++.h.gch")

	if info, err := os.Lstat(gchPath); err == nil && info.Mode().IsRegular() && info.Size() > 1024 {
		_ = os.Chmod(baseDir, 0o755)
		_ = os.Chmod(bitsDir, 0o755)
		_ = os.Chmod(gchPath, 0o644)
		e.pchMu.Lock()
		e.pchIncludeDir = baseDir
		e.pchMu.Unlock()
		return true
	}

	if err := os.MkdirAll(pchRoot, 0o700); err != nil {
		return false
	}
	if err := os.MkdirAll(bitsDir, 0o755); err != nil {
		return false
	}
	_ = os.Chmod(baseDir, 0o755)
	_ = os.Chmod(bitsDir, 0o755)
	// Verify none of the created path components are symlinks before writing.
	for _, p := range []string{pchRoot, baseDir, bitsDir} {
		if info, err := os.Lstat(p); err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return false
		}
	}

	tmpSrcFile, err := os.CreateTemp(bitsDir, "stdc++.src-*.hpp")
	if err != nil {
		return false
	}
	tmpSrc := tmpSrcFile.Name()
	_, writeErr := tmpSrcFile.WriteString("#include <bits/stdc++.h>\n")
	closeErr := tmpSrcFile.Close()
	defer os.Remove(tmpSrc)
	if writeErr != nil || closeErr != nil {
		return false
	}

	tmpGchFile, err := os.CreateTemp(bitsDir, "stdc++.h.gch.tmp-*")
	if err != nil {
		return false
	}
	tmpGch := tmpGchFile.Name()
	_ = tmpGchFile.Close()
	defer os.Remove(tmpGch)

	buildCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	cmd := exec.CommandContext(buildCtx, e.tools.Gpp, "-std=gnu++20", "-O2", "-x", "c++-header", tmpSrc, "-o", tmpGch)
	if err := cmd.Run(); err != nil {
		return false
	}
	// Allow isolate's bind-mounted unprivileged UID to read the compiled standard header inside pch/<suffix>.
	_ = os.Chmod(tmpGch, 0o644)
	if err := os.Rename(tmpGch, gchPath); err != nil {
		return false
	}
	e.pchMu.Lock()
	e.pchIncludeDir = baseDir
	e.pchMu.Unlock()
	return true
}

// CompileCacheStats returns cumulative compile cache hits and misses for telemetry and tests.
func (e *Engine) CompileCacheStats() (hits, misses uint64) {
	return e.compileHits.Load(), e.compileMisses.Load()
}

func (e *Engine) acquireBox(ctx context.Context) (int, error) {
	select {
	case id := <-e.freeBox:
		return id, nil
	case <-ctx.Done():
		return 0, ctx.Err()
	}
}

func (e *Engine) lockCompileKey(key string) func() {
	e.compileMu.Lock()
	entry, ok := e.compileLocks[key]
	if !ok {
		entry = &compileLockEntry{}
		e.compileLocks[key] = entry
	}
	entry.refs++
	e.compileMu.Unlock()

	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		e.compileMu.Lock()
		entry.refs--
		if entry.refs <= 0 && e.compileLocks[key] == entry {
			delete(e.compileLocks, key)
		}
		e.compileMu.Unlock()
	}
}

func compilerFlagsKey(lang, pchDir string) string {
	switch lang {
	case "cpp":
		return "g++ -std=gnu++20 -O2 -pipe|pch=" + pchDir
	case "java":
		return "javac -encoding UTF-8"
	case "python":
		return "python3 -m py_compile"
	default:
		return lang
	}
}

func computeToolchainHash(tools toolchain.Bins) string {
	var sb strings.Builder
	for _, spec := range [][]string{{tools.Gpp, "--version"}, {tools.Javac, "-version"}, {tools.Python, "--version"}} {
		cmd := exec.Command(spec[0], spec[1:]...)
		toolchain.ApplyEnv(cmd, spec[0])
		out, err := cmd.CombinedOutput()
		if err == nil {
			firstLine := strings.SplitN(string(out), "\n", 2)[0]
			sb.WriteString(strings.TrimSpace(firstLine))
			sb.WriteByte('\n')
		}
	}
	if sb.Len() == 0 {
		sb.WriteString("pxl-default-toolchain")
	}
	return cas.SHA256Hex([]byte(sb.String()))[:16]
}

// Compile builds (or hits local CAS compile-cache for) source code in cpp, java, or python.
// Uses per-key locking, atomic temp-dir staging, and runs compilers inside `isolate` when in
// `linux_isolate` mode so `#include "/etc/pxl-worker/env"` can never read host secrets or CAS.
func (e *Engine) Compile(ctx context.Context, language, sourceCode string) (*CompiledArtifact, error) {
	lang := normalizeLanguage(language)
	srcHash := cas.SHA256Hex([]byte(sourceCode))
	pchDir := e.activePchDir()
	flagsKey := compilerFlagsKey(lang, pchDir)
	compileKey := cas.SHA256Hex([]byte(fmt.Sprintf("%s|%s|%s|%s|%s", e.toolchainHash, e.mode, lang, flagsKey, srcHash)))
	cacheDir, err := e.casStore.CompileCacheDir(compileKey)
	if err != nil {
		return nil, err
	}

	unlock := e.lockCompileKey(compileKey)
	defer unlock()

	if cached := readCachedArtifact(lang, compileKey, cacheDir); cached != nil {
		e.compileHits.Add(1)
		return cached, nil
	}

	// Stage compilation in a unique private temp directory, then atomically rename into cacheDir.
	stageDir, err := os.MkdirTemp(e.casStore.TmpDir(), "compile-*")
	if err != nil {
		return nil, err
	}
	defer removeAllWritable(stageDir)

	var compileOut string
	var isCE bool
	if e.mode == "linux_isolate" {
		compileOut, isCE, err = e.compileInIsolate(ctx, lang, sourceCode, stageDir, pchDir)
	} else {
		compileOut, isCE, err = e.compileInProcessDev(ctx, lang, sourceCode, stageDir, pchDir)
	}
	if err != nil {
		// Infrastructure/cancel failure: NEVER poison the compile cache with `.pxl-ce`!
		return nil, err
	}

	markerName := ".pxl-ok"
	if isCE {
		markerName = ".pxl-ce"
	}
	if err := os.WriteFile(filepath.Join(stageDir, markerName), []byte(compileOut), 0o600); err != nil {
		return nil, fmt.Errorf("write compile cache marker: %w", err)
	}

	// Clean any corrupt markerless leftover directory under our exclusive key lock so rename never
	// fails permanently with ENOTEMPTY.
	_ = removeAllWritable(cacheDir)
	if renameErr := os.Rename(stageDir, cacheDir); renameErr != nil {
		if cached := readCachedArtifact(lang, compileKey, cacheDir); cached != nil {
			e.compileHits.Add(1)
			return cached, nil
		}
		return nil, renameErr
	}

	e.compileMisses.Add(1)
	return &CompiledArtifact{
		Language:      lang,
		CompileKey:    compileKey,
		Dir:           cacheDir,
		EntryPath:     entryPathFor(lang, cacheDir),
		CompileOutput: compileOut,
		CompileError:  isCE,
		CacheHit:      false,
	}, nil
}

func readCachedArtifact(lang, compileKey, cacheDir string) *CompiledArtifact {
	okMarker := filepath.Join(cacheDir, ".pxl-ok")
	if out, err := os.ReadFile(okMarker); err == nil {
		now := time.Now()
		_ = os.Chtimes(okMarker, now, now)
		_ = os.Chtimes(cacheDir, now, now)
		return &CompiledArtifact{
			Language:      lang,
			CompileKey:    compileKey,
			Dir:           cacheDir,
			EntryPath:     entryPathFor(lang, cacheDir),
			CompileOutput: string(out),
			CompileError:  false,
			CacheHit:      true,
		}
	}
	errMarker := filepath.Join(cacheDir, ".pxl-ce")
	if out, err := os.ReadFile(errMarker); err == nil {
		now := time.Now()
		_ = os.Chtimes(errMarker, now, now)
		_ = os.Chtimes(cacheDir, now, now)
		return &CompiledArtifact{
			Language:      lang,
			CompileKey:    compileKey,
			Dir:           cacheDir,
			CompileOutput: string(out),
			CompileError:  true,
			CacheHit:      true,
		}
	}
	return nil
}

func (e *Engine) compileInIsolate(ctx context.Context, lang, sourceCode, stageDir, pchDir string) (string, bool, error) {
	boxID, err := e.acquireBox(ctx)
	if err != nil {
		return "", false, err
	}
	defer func() { e.freeBox <- boxID }()

	boxFlag := fmt.Sprintf("--box-id=%d", boxID)
	_ = exec.Command(e.isolatePath, "--cg", boxFlag, "--cleanup").Run()
	initCmd := exec.CommandContext(ctx, e.isolatePath, "--cg", boxFlag, "--init")
	boxDirBytes, err := initCmd.Output()
	if err != nil {
		return "", false, fmt.Errorf("isolate --init (compile) failed: %w", err)
	}
	defer func() {
		_ = exec.Command(e.isolatePath, "--cg", boxFlag, "--cleanup").Run()
	}()

	workDir := filepath.Join(strings.TrimSpace(string(boxDirBytes)), "box")
	srcName := sourceFileName(lang)
	if err := os.WriteFile(filepath.Join(workDir, srcName), []byte(sourceCode), 0o444); err != nil {
		return "", false, err
	}

	metaFile, err := os.CreateTemp(e.casStore.TmpDir(), "iso-comp-meta-*")
	if err != nil {
		return "", false, err
	}
	metaPath := metaFile.Name()
	_ = metaFile.Close()
	defer os.Remove(metaPath)

	args := []string{
		"--cg",
		boxFlag,
		"--silent",
		"--meta=" + metaPath,
		"--time=15",
		"--wall-time=20",
		"--cg-mem=1048576", // 1 GiB compile memory ceiling
		"--processes=64",
		"--fsize=49152", // 48 MiB max output binary size (prevents Live USB tmpfs ENOSPC)
		"--dir=/etc/alternatives:maybe",
		"--env=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
	}
	if pchDir != "" && lang == "cpp" {
		args = append(args, "--dir="+pchDir)
	}
	args = append(args, "--run", "--")

	switch lang {
	case "cpp":
		gppArgs := []string{"/usr/bin/g++", "-std=gnu++20", "-O2", "-pipe"}
		if pchDir != "" {
			gppArgs = append(gppArgs, "-I"+pchDir)
		}
		gppArgs = append(gppArgs, "-o", "main", "main.cpp")
		args = append(args, gppArgs...)
	case "java":
		args = append(args, "/usr/bin/javac", "-J-XX:+UseSerialGC", "-J-Xmx512m", "-encoding", "UTF-8", "Main.java")
	case "python":
		args = append(args, "/usr/bin/python3", "-m", "py_compile", "main.py")
	default:
		return "", false, fmt.Errorf("unsupported language %q", lang)
	}

	compCtx, cancel := context.WithTimeout(ctx, CompileTimeout+2*time.Second)
	defer cancel()

	cmd := exec.CommandContext(compCtx, e.isolatePath, args...)
	var combined limitedBuffer
	combined.max = MaxCompileOutputBytes
	cmd.Stdout = &combined
	cmd.Stderr = &combined
	runErr := cmd.Run()

	if ctx.Err() != nil {
		return "", false, ctx.Err()
	}

	meta, metaOk := parseIsolateMeta(metaPath)
	if !metaOk || meta.status == "XX" {
		return "", false, fmt.Errorf("isolate compiler internal failure: %s (%v)", meta.message, runErr)
	}

	output := combined.String()
	if meta.status == "TO" {
		return "Compilation timed out.\n" + output, true, nil
	}
	if runErr != nil || meta.exitCode != 0 || meta.status == "SG" || meta.status == "RE" {
		return output, true, nil
	}

	// Copy only regular compiled outputs out of box safely (no symlinks!).
	switch lang {
	case "cpp":
		if err := copyRegularNoFollow(filepath.Join(workDir, "main"), filepath.Join(stageDir, "main"), 0o555); err != nil {
			return "", false, fmt.Errorf("stage compiled cpp binary: %w", err)
		}
	case "python":
		if err := os.WriteFile(filepath.Join(stageDir, "main.py"), []byte(sourceCode), 0o444); err != nil {
			return "", false, err
		}
	case "java":
		entries, err := os.ReadDir(workDir)
		if err != nil {
			return "", false, err
		}
		classCount := 0
		for _, ent := range entries {
			if strings.HasSuffix(ent.Name(), ".class") {
				if err := copyRegularNoFollow(filepath.Join(workDir, ent.Name()), filepath.Join(stageDir, ent.Name()), 0o444); err != nil {
					return "", false, err
				}
				classCount++
			}
		}
		if classCount == 0 {
			return "javac produced no .class files.\n" + output, true, nil
		}
	}

	return output, false, nil
}

func (e *Engine) compileInProcessDev(ctx context.Context, lang, sourceCode, stageDir, pchDir string) (string, bool, error) {
	compCtx, cancel := context.WithTimeout(ctx, CompileTimeout)
	defer cancel()

	var cmd *exec.Cmd
	switch lang {
	case "cpp":
		srcPath := filepath.Join(stageDir, "main.cpp")
		binPath := filepath.Join(stageDir, cppBinaryName())
		if err := os.WriteFile(srcPath, []byte(sourceCode), 0o444); err != nil {
			return "", false, err
		}
		args := []string{"-std=gnu++20", "-O2", "-pipe"}
		if pchDir != "" {
			args = append(args, "-I"+pchDir)
		}
		args = append(args, "-o", binPath, srcPath)
		cmd = exec.CommandContext(compCtx, e.tools.Gpp, args...)
	case "java":
		srcPath := filepath.Join(stageDir, "Main.java")
		if err := os.WriteFile(srcPath, []byte(sourceCode), 0o444); err != nil {
			return "", false, err
		}
		cmd = exec.CommandContext(compCtx, e.tools.Javac, "-encoding", "UTF-8", "-d", stageDir, srcPath)
	case "python":
		srcPath := filepath.Join(stageDir, "main.py")
		if err := os.WriteFile(srcPath, []byte(sourceCode), 0o444); err != nil {
			return "", false, err
		}
		cmd = exec.CommandContext(compCtx, e.tools.Python, "-m", "py_compile", srcPath)
	default:
		return "", false, fmt.Errorf("unsupported language %q", lang)
	}

	cmd.Dir = stageDir
	toolchain.ApplyEnv(cmd, e.tools.Gpp, e.tools.Javac, e.tools.Java, e.tools.Python)
	prepareCmdForGroupKill(cmd)
	var combined limitedBuffer
	combined.max = MaxCompileOutputBytes
	cmd.Stdout = &combined
	cmd.Stderr = &combined
	runErr := runWithProcessGroupKill(compCtx, cmd)
	output := combined.String()

	if ctx.Err() != nil {
		return "", false, ctx.Err()
	}
	if compCtx.Err() == context.DeadlineExceeded {
		return "Compilation timed out.\n" + output, true, nil
	}
	if runErr != nil {
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) {
			return output, true, nil
		}
		return "", false, runErr
	}
	if lang == "cpp" {
		_ = os.Chmod(filepath.Join(stageDir, cppBinaryName()), 0o555)
	}
	return output, false, nil
}

// Run executes a compiled artifact on a single testcase using either ioi/isolate or process_dev.
func (e *Engine) Run(ctx context.Context, spec RunSpec) (*RunResult, error) {
	if spec.Artifact == nil {
		return nil, errors.New("RunSpec.Artifact is nil")
	}
	if spec.TimeLimitMs <= 0 {
		spec.TimeLimitMs = 2000
	}
	if spec.MemoryLimitMb <= 0 {
		spec.MemoryLimitMb = 256
	}
	if spec.OutputCapBytes <= 0 {
		spec.OutputCapBytes = DefaultOutputCapBytes
	}
	scale := float64(spec.CPUScaleMilli) / 1000.0
	if scale < 0.25 || scale > 4.0 {
		scale = 1.0
	}

	localLimitMs := int(float64(spec.TimeLimitMs) * scale)
	if localLimitMs < 200 {
		localLimitMs = 200
	}

	if e.casStore != nil && spec.Artifact.Dir != "" {
		e.casStore.AcquireCompileDir(spec.Artifact.Dir)
		defer e.casStore.ReleaseCompileDir(spec.Artifact.Dir)
	}

	if e.mode == "linux_isolate" {
		return e.runIsolate(ctx, spec, localLimitMs)
	}
	return e.runProcessDev(ctx, spec, localLimitMs)
}

func (e *Engine) runIsolate(ctx context.Context, spec RunSpec, localLimitMs int) (*RunResult, error) {
	boxID, err := e.acquireBox(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { e.freeBox <- boxID }()

	boxFlag := fmt.Sprintf("--box-id=%d", boxID)
	_ = exec.Command(e.isolatePath, "--cg", boxFlag, "--cleanup").Run()
	initCmd := exec.CommandContext(ctx, e.isolatePath, "--cg", boxFlag, "--init")
	boxDirBytes, err := initCmd.Output()
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("isolate --init failed: %w", err)
	}
	defer func() {
		_ = exec.Command(e.isolatePath, "--cg", boxFlag, "--cleanup").Run()
	}()

	workDir := filepath.Join(strings.TrimSpace(string(boxDirBytes)), "box")
	if err := stageArtifactIntoBox(spec.Artifact, workDir); err != nil {
		return nil, err
	}

	metaFile, err := os.CreateTemp(e.casStore.TmpDir(), "pxl-iso-meta-*.txt")
	if err != nil {
		return nil, err
	}
	metaPath := metaFile.Name()
	_ = metaFile.Close()
	defer os.Remove(metaPath)

	timeSec := float64(localLimitMs) / 1000.0
	wallSec := timeSec*2.0 + 1.5
	memKb := spec.MemoryLimitMb * 1024
	fsizeKb := int(spec.OutputCapBytes / 1024)
	if fsizeKb < 1024 {
		fsizeKb = 1024
	}

	procs := "1"
	if spec.Artifact.Language == "java" {
		procs = "64"
		// Give JVM cgroup headroom above -Xmx for metaspace + -Xss64m thread stack.
		javaMemMb := spec.MemoryLimitMb + 128
		if javaMemMb < 512 {
			javaMemMb = 512
		}
		memKb = javaMemMb * 1024
	}

	args := []string{
		"--cg",
		boxFlag,
		"--silent",
		"--meta=" + metaPath,
		fmt.Sprintf("--time=%.3f", timeSec),
		"--extra-time=0.25",
		fmt.Sprintf("--wall-time=%.3f", wallSec),
		fmt.Sprintf("--cg-mem=%d", memKb),
		"--processes=" + procs,
		fmt.Sprintf("--fsize=%d", fsizeKb),
		"--dir=/etc/alternatives:maybe",
	}
	if spec.Artifact.Language == "java" && e.javaCDSPath != "" {
		args = append(args, "--dir="+filepath.Dir(e.javaCDSPath))
	}
	args = append(args, "--run", "--")

	switch spec.Artifact.Language {
	case "cpp":
		args = append(args, "./main")
	case "java":
		javaArgs := []string{"/usr/bin/java", "-XX:+UseSerialGC", "-Xss64m", fmt.Sprintf("-Xmx%dm", spec.MemoryLimitMb)}
		if e.javaCDSPath != "" {
			javaArgs = append(javaArgs, "-XX:SharedArchiveFile="+e.javaCDSPath)
		}
		javaArgs = append(javaArgs, "Main")
		args = append(args, javaArgs...)
	case "python":
		args = append(args, "/usr/bin/python3", "main.py")
	}

	runCtx, cancel := context.WithTimeout(ctx, time.Duration(wallSec*1000+5000)*time.Millisecond)
	defer cancel()

	// Attach stdin/stdout/stderr on the HOST side (never box-resident files!) so untrusted code
	// inside `/box` can NEVER replace `_out.txt` with a symlink to `/etc/pxl-worker/env`.
	cmd := exec.CommandContext(runCtx, e.isolatePath, args...)
	if spec.StdinPath != "" {
		inF, openErr := os.Open(spec.StdinPath)
		if openErr != nil {
			return nil, openErr
		}
		defer inF.Close()
		cmd.Stdin = inF
	} else {
		cmd.Stdin = bytes.NewReader(spec.StdinBytes)
	}

	outCap := minInt64(spec.OutputCapBytes, DefaultOutputCapBytes)
	var stdoutBuf *limitedBuffer
	var stdoutFile *limitedFileWriter
	if spec.StdoutPath != "" {
		fw, fErr := newLimitedFileWriter(spec.StdoutPath, outCap, cancel)
		if fErr != nil {
			return nil, fErr
		}
		stdoutFile = fw
		defer stdoutFile.Close()
		cmd.Stdout = stdoutFile
	} else {
		stdoutBuf = &limitedBuffer{max: int(outCap), onTruncate: cancel}
		cmd.Stdout = stdoutBuf
	}
	stderrBuf := &limitedBuffer{max: 16 * 1024}
	cmd.Stderr = stderrBuf

	runErr := cmd.Run()
	if stdoutFile != nil {
		if flushErr := stdoutFile.Close(); flushErr != nil {
			return nil, fmt.Errorf("flush stdout file: %w", flushErr)
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	var stdoutStr string
	var truncated bool
	if stdoutFile != nil {
		truncated = stdoutFile.truncated
	} else {
		stdoutStr = stdoutBuf.String()
		truncated = stdoutBuf.truncated
	}

	meta, metaOk := parseIsolateMeta(metaPath)
	if !metaOk {
		if truncated {
			return &RunResult{
				Verdict:   "OLE",
				Stdout:    stdoutStr,
				Stderr:    stderrBuf.String(),
				Truncated: true,
			}, nil
		}
		return nil, fmt.Errorf("isolate produced no metadata (err=%v)", runErr)
	}

	res := &RunResult{
		Verdict:   "OK",
		CPUMs:     int(meta.timeSec * 1000),
		WallMs:    int(meta.wallSec * 1000),
		MemoryKb:  meta.cgMemKb,
		ExitCode:  meta.exitCode,
		Stdout:    stdoutStr,
		Stderr:    stderrBuf.String(),
		Truncated: truncated,
	}

	if truncated {
		res.Verdict = "OLE"
		return res, nil
	}

	switch meta.status {
	case "TO":
		res.Verdict = "TLE"
		if res.CPUMs < localLimitMs {
			res.CPUMs = localLimitMs
		}
	case "SG", "RE":
		if meta.cgOomKilled || (meta.cgMemKb > 0 && res.MemoryKb >= memKb) {
			res.Verdict = "MLE"
		} else if meta.exitSig == 25 { // SIGXFSZ
			res.Verdict = "OLE"
		} else {
			res.Verdict = "RTE"
		}
	case "XX":
		return nil, fmt.Errorf("isolate internal error: %s", meta.message)
	default:
		if res.ExitCode != 0 {
			res.Verdict = "RTE"
		}
	}
	return res, nil
}

func (e *Engine) runProcessDev(ctx context.Context, spec RunSpec, localLimitMs int) (*RunResult, error) {
	runCtx, cancel := context.WithTimeout(ctx, time.Duration(localLimitMs)*time.Millisecond)
	defer cancel()

	var cmd *exec.Cmd
	switch spec.Artifact.Language {
	case "cpp":
		cmd = exec.CommandContext(runCtx, spec.Artifact.EntryPath)
	case "java":
		cmd = exec.CommandContext(runCtx, e.tools.Java, "-XX:+UseSerialGC", "-Xss64m", fmt.Sprintf("-Xmx%dm", spec.MemoryLimitMb), "-cp", spec.Artifact.Dir, "Main")
	case "python":
		cmd = exec.CommandContext(runCtx, e.tools.Python, spec.Artifact.EntryPath)
	default:
		return nil, fmt.Errorf("unsupported language %q", spec.Artifact.Language)
	}

	toolchain.ApplyEnv(cmd, e.tools.Gpp, e.tools.Javac, e.tools.Java, e.tools.Python)
	prepareCmdForGroupKill(cmd)
	if spec.StdinPath != "" {
		f, err := os.Open(spec.StdinPath)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		cmd.Stdin = f
	} else {
		cmd.Stdin = bytes.NewReader(spec.StdinBytes)
	}

	var stdoutBuf *limitedBuffer
	var stdoutFile *limitedFileWriter
	if spec.StdoutPath != "" {
		fw, fErr := newLimitedFileWriter(spec.StdoutPath, minInt64(spec.OutputCapBytes, DefaultOutputCapBytes), cancel)
		if fErr != nil {
			return nil, fErr
		}
		stdoutFile = fw
		defer stdoutFile.Close()
		cmd.Stdout = stdoutFile
	} else {
		stdoutBuf = &limitedBuffer{max: int(minInt64(spec.OutputCapBytes, 8*1024*1024)), onTruncate: cancel}
		cmd.Stdout = stdoutBuf
	}
	stderrBuf := &limitedBuffer{max: 16 * 1024}
	cmd.Stderr = stderrBuf

	start := time.Now()
	err := runWithProcessGroupKill(runCtx, cmd)
	wallMs := int(time.Since(start).Milliseconds())

	if stdoutFile != nil {
		if flushErr := stdoutFile.Close(); flushErr != nil {
			return nil, fmt.Errorf("flush stdout file: %w", flushErr)
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	var stdoutStr string
	var truncated bool
	if stdoutFile != nil {
		truncated = stdoutFile.truncated
	} else {
		stdoutStr = stdoutBuf.String()
		truncated = stdoutBuf.truncated
	}

	res := &RunResult{
		Verdict:   "OK",
		CPUMs:     wallMs,
		WallMs:    wallMs,
		Stdout:    stdoutStr,
		Stderr:    stderrBuf.String(),
		Truncated: truncated,
	}

	if truncated {
		res.Verdict = "OLE"
		return res, nil
	}
	if runCtx.Err() == context.DeadlineExceeded {
		res.Verdict = "TLE"
		res.ExitCode = 124
		res.CPUMs = localLimitMs
		return res, nil
	}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			res.ExitCode = exitErr.ExitCode()
		} else {
			res.ExitCode = 1
		}
		res.Verdict = "RTE"
		return res, nil
	}
	return res, nil
}

func normalizeLanguage(lang string) string {
	switch strings.ToLower(strings.TrimSpace(lang)) {
	case "cpp", "c++", "g++", "cxx":
		return "cpp"
	case "java":
		return "java"
	case "python", "python3", "py":
		return "python"
	default:
		return strings.ToLower(strings.TrimSpace(lang))
	}
}

func sourceFileName(lang string) string {
	switch lang {
	case "cpp":
		return "main.cpp"
	case "java":
		return "Main.java"
	default:
		return "main.py"
	}
}

func entryPathFor(lang, dir string) string {
	switch lang {
	case "cpp":
		return filepath.Join(dir, cppBinaryName())
	case "java":
		return "Main"
	default:
		return filepath.Join(dir, "main.py")
	}
}

func stageArtifactIntoBox(art *CompiledArtifact, boxDir string) error {
	switch art.Language {
	case "cpp":
		return hardlinkOrCopy(filepath.Join(art.Dir, cppBinaryName()), filepath.Join(boxDir, cppBinaryName()), 0o555)
	case "python":
		return hardlinkOrCopy(filepath.Join(art.Dir, "main.py"), filepath.Join(boxDir, "main.py"), 0o444)
	case "java":
		entries, err := os.ReadDir(art.Dir)
		if err != nil {
			return err
		}
		for _, ent := range entries {
			if !ent.IsDir() && strings.HasSuffix(ent.Name(), ".class") {
				if err := hardlinkOrCopy(filepath.Join(art.Dir, ent.Name()), filepath.Join(boxDir, ent.Name()), 0o444); err != nil {
					return err
				}
			}
		}
		return nil
	default:
		return fmt.Errorf("cannot stage unknown language %q", art.Language)
	}
}

func hardlinkOrCopy(src, dst string, mode os.FileMode) error {
	_ = os.Chmod(src, mode)
	if err := os.Link(src, dst); err == nil {
		return nil
	}
	return copyRegularNoFollow(src, dst, mode)
}

type isolateMeta struct {
	timeSec     float64
	wallSec     float64
	cgMemKb     int
	exitCode    int
	exitSig     int
	status      string
	message     string
	cgOomKilled bool
}

func parseIsolateMeta(path string) (isolateMeta, bool) {
	var m isolateMeta
	data, err := os.ReadFile(path)
	if err != nil || len(bytes.TrimSpace(data)) == 0 {
		return m, false
	}
	for _, line := range strings.Split(string(data), "\n") {
		k, v, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		switch k {
		case "time":
			m.timeSec, _ = strconv.ParseFloat(v, 64)
		case "time-wall":
			m.wallSec, _ = strconv.ParseFloat(v, 64)
		case "cg-mem", "max-rss":
			if val, err := strconv.Atoi(v); err == nil && val > m.cgMemKb {
				m.cgMemKb = val
			}
		case "exitcode":
			m.exitCode, _ = strconv.Atoi(v)
		case "exitsig":
			m.exitSig, _ = strconv.Atoi(v)
		case "status":
			m.status = v
		case "message":
			m.message = v
		case "cg-oom-killed":
			m.cgOomKilled = v == "1"
		}
	}
	return m, true
}

type limitedBuffer struct {
	buf        bytes.Buffer
	max        int
	truncated  bool
	onTruncate func()
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	n := len(p)
	wasTruncated := l.truncated
	if l.buf.Len() < l.max {
		rem := l.max - l.buf.Len()
		if len(p) > rem {
			l.buf.Write(p[:rem])
			l.truncated = true
		} else {
			l.buf.Write(p)
		}
	} else if len(p) > 0 {
		l.truncated = true
	}
	if l.truncated && !wasTruncated && l.onTruncate != nil {
		l.onTruncate()
	}
	return n, nil
}

func (l *limitedBuffer) String() string { return l.buf.String() }

// limitedFileWriter streams child stdout into a host-side file through a 64 KiB buffer
// while strictly capping bytes written to `max` and flagging OLE truncation cleanly.
type limitedFileWriter struct {
	file       *os.File
	bw         *bufio.Writer
	max        int64
	written    int64
	truncated  bool
	closed     bool
	onTruncate func()
}

func newLimitedFileWriter(path string, max int64, onTruncate func()) (*limitedFileWriter, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	return &limitedFileWriter{
		file:       f,
		bw:         bufio.NewWriterSize(f, 64*1024),
		max:        max,
		onTruncate: onTruncate,
	}, nil
}

func (l *limitedFileWriter) Write(p []byte) (int, error) {
	origLen := len(p)
	wasTruncated := l.truncated
	if l.written >= l.max {
		if origLen > 0 {
			l.truncated = true
			if !wasTruncated && l.onTruncate != nil {
				l.onTruncate()
			}
		}
		return origLen, nil
	}
	rem := l.max - l.written
	toWrite := p
	if int64(len(p)) > rem {
		toWrite = p[:rem]
		l.truncated = true
	}
	if len(toWrite) > 0 {
		n, err := l.bw.Write(toWrite)
		l.written += int64(n)
		if err != nil {
			return n, err
		}
	}
	if l.truncated && !wasTruncated && l.onTruncate != nil {
		l.onTruncate()
	}
	return origLen, nil
}

func (l *limitedFileWriter) Close() error {
	if l.closed {
		return nil
	}
	l.closed = true
	flushErr := l.bw.Flush()
	closeErr := l.file.Close()
	if flushErr != nil {
		return flushErr
	}
	return closeErr
}

func minInt64(a, b int64) int64 {
	if a < b {
		return a
	}
	return b
}

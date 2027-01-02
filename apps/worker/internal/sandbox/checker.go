package sandbox

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/toolchain"
)

const (
	MaxCheckerFiles        = 64
	MaxCheckerTotalBytes   = 8 * 1024 * 1024 // 8 MiB max combined validator sources
	MaxCheckerMessageBytes = 4096
	CheckerTimeLimitSec    = 10
	CheckerWallLimitSec    = 15
	CheckerMemoryLimitKb   = 512 * 1024 // 512 MiB
)

// CheckerFile is a single source/header file from a problem's `output_validators/**` tree.
type CheckerFile struct {
	Path   string
	Sha256 string
	Bytes  []byte
}

// CustomCheckerSpec describes a custom output validator sourced from an authorized manifest.
type CustomCheckerSpec struct {
	Protocol string // "testlib" | "icpc" (auto-detected if empty)
	Flags    string
	Files    []CheckerFile
}

// CompiledChecker holds a cached compiled custom checker binary (or validated Python script).
type CompiledChecker struct {
	Protocol      string   // "testlib" | "icpc"
	Runtime       string   // "cpp" | "python"
	Flags         []string // safely tokenized validator_flags for ICPC validators
	CompileKey    string
	Dir           string
	EntryName     string // filename inside Dir (e.g. "checker" / "checker.exe" / "checker.py")
	CompileOutput string
	CompileError  bool
	CacheHit      bool
}

// CheckerExecResult is the verdict returned by executing a custom checker on one testcase.
type CheckerExecResult struct {
	Verdict  string // "AC" | "WA" | "JUDGE_ERROR"
	Message  string
	ExitCode int
}

// sanitizeCheckerRelPath validates a relative path inside output_validators/ (no traversal,
// no absolute paths, and no leading '-' segments that could inject compiler/interpreter flags).
func sanitizeCheckerRelPath(raw string) (string, error) {
	norm := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if norm == "" || strings.ContainsRune(norm, 0) || strings.HasPrefix(norm, "/") {
		return "", fmt.Errorf("invalid checker file path %q", raw)
	}
	cleaned := path.Clean(norm)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || strings.Contains(cleaned, "/../") {
		return "", fmt.Errorf("checker file path escapes root: %q", raw)
	}
	for _, seg := range strings.Split(cleaned, "/") {
		if seg == "" || strings.HasPrefix(seg, "-") {
			return "", fmt.Errorf("checker file path has unsafe segment %q", seg)
		}
	}
	return cleaned, nil
}

// stripSingleTopDir removes a shared single top-level directory (e.g. "checker/") when all files share it,
// matching DOMjudge/Kattis output_validators/<name>/... layouts so `#include "testlib.h"` resolves cleanly.
func stripSingleTopDir(paths []string) []string {
	if len(paths) == 0 {
		return paths
	}
	firstSlash := strings.IndexByte(paths[0], '/')
	if firstSlash <= 0 {
		return paths
	}
	prefix := paths[0][:firstSlash+1]
	for _, p := range paths[1:] {
		if !strings.HasPrefix(p, prefix) {
			return paths
		}
	}
	out := make([]string, len(paths))
	for i, p := range paths {
		out[i] = strings.TrimPrefix(p, prefix)
	}
	return out
}

func isCppSourceExt(p string) bool {
	ext := strings.ToLower(path.Ext(p))
	return ext == ".cpp" || ext == ".cc" || ext == ".cxx"
}

func isHeaderExt(p string) bool {
	ext := strings.ToLower(path.Ext(p))
	return ext == ".h" || ext == ".hpp" || ext == ".hh"
}

func detectCheckerProtocol(requested string, files []CheckerFile) string {
	switch strings.ToLower(strings.TrimSpace(requested)) {
	case "testlib":
		return "testlib"
	case "icpc", "kattis", "domjudge":
		return "icpc"
	}
	for _, f := range files {
		if !isCppSourceExt(f.Path) && !isHeaderExt(f.Path) {
			continue
		}
		sample := f.Bytes
		if len(sample) > 128*1024 {
			sample = sample[:128*1024]
		}
		text := string(sample)
		if strings.Contains(text, "registerTestlibCmd") || strings.Contains(text, "testlib.h") {
			return "testlib"
		}
	}
	return "icpc"
}

func checkerBinaryName() string {
	if cppBinaryName() == "main.exe" {
		return "checker.exe"
	}
	return "checker"
}

func tokenizeValidatorFlags(raw string) []string {
	fields := strings.Fields(strings.TrimSpace(raw))
	if len(fields) > 32 {
		fields = fields[:32]
	}
	out := make([]string, 0, len(fields))
	for _, f := range fields {
		if len(f) <= 128 && !strings.ContainsRune(f, 0) {
			out = append(out, f)
		}
	}
	return out
}

func resolveTestlibIncludeDir() string {
	if d := strings.TrimSpace(os.Getenv("PXL_TESTLIB_DIR")); d != "" {
		if info, err := os.Stat(d); err == nil && info.IsDir() {
			return d
		}
	}
	for _, cand := range []string{"/opt/pxl-testlib", "/usr/local/include/testlib"} {
		if info, err := os.Stat(cand); err == nil && info.IsDir() {
			return cand
		}
	}
	return ""
}

// CompileCustomChecker compiles (or hits the local CAS compile cache for) a custom output validator.
// Supports C++ (`testlib.h` or ICPC/Kattis validators) and Python validators.
func (e *Engine) CompileCustomChecker(ctx context.Context, spec CustomCheckerSpec) (*CompiledChecker, error) {
	if len(spec.Files) == 0 {
		return nil, errors.New("custom checker manifest has no validator files")
	}
	if len(spec.Files) > MaxCheckerFiles {
		return nil, fmt.Errorf("custom checker exceeds max file count (%d)", MaxCheckerFiles)
	}

	cleaned := make([]CheckerFile, len(spec.Files))
	rawPaths := make([]string, len(spec.Files))
	var totalBytes int64
	for i, f := range spec.Files {
		p, err := sanitizeCheckerRelPath(f.Path)
		if err != nil {
			return nil, err
		}
		totalBytes += int64(len(f.Bytes))
		if totalBytes > MaxCheckerTotalBytes {
			return nil, fmt.Errorf("custom checker sources exceed %d bytes", MaxCheckerTotalBytes)
		}
		cleaned[i] = CheckerFile{Path: p, Sha256: f.Sha256, Bytes: f.Bytes}
		rawPaths[i] = p
	}
	stripped := stripSingleTopDir(rawPaths)
	for i := range cleaned {
		cleaned[i].Path = stripped[i]
	}
	sort.Slice(cleaned, func(i, j int) bool {
		return cleaned[i].Path < cleaned[j].Path
	})

	// Pick runtime & source files (C++ takes priority over Python helper scripts).
	var cppSources []string
	var pySources []string
	for _, f := range cleaned {
		base := strings.ToLower(path.Base(f.Path))
		if base == "build" || base == "run" || strings.HasPrefix(base, ".pxl-checker-") || base == cas.CompileCachePinnedMarker {
			continue
		}
		if isCppSourceExt(f.Path) {
			cppSources = append(cppSources, f.Path)
		} else if strings.ToLower(path.Ext(f.Path)) == ".py" {
			pySources = append(pySources, f.Path)
		}
	}

	runtime := ""
	entryName := ""
	switch {
	case len(cppSources) > 0:
		runtime = "cpp"
		entryName = checkerBinaryName()
	case len(pySources) > 0:
		runtime = "python"
		entryName = pySources[0]
		for _, p := range pySources {
			base := strings.ToLower(path.Base(p))
			if base == "validator.py" || base == "checker.py" || base == "check.py" || base == "main.py" {
				entryName = p
				break
			}
		}
	default:
		return nil, errors.New("custom checker contains no supported C++ (.cpp/.cc/.cxx) or Python (.py) validator source")
	}

	// Filter out reserved cache markers and (for C++ builds) any pre-built output binary colliding with entryName.
	stageFiles := make([]CheckerFile, 0, len(cleaned))
	for _, f := range cleaned {
		base := path.Base(f.Path)
		if strings.HasPrefix(base, ".pxl-checker-") || base == cas.CompileCachePinnedMarker {
			continue
		}
		if runtime == "cpp" && f.Path == entryName {
			continue
		}
		stageFiles = append(stageFiles, f)
	}

	protocol := detectCheckerProtocol(spec.Protocol, stageFiles)
	flags := tokenizeValidatorFlags(spec.Flags)
	testlibDir := resolveTestlibIncludeDir()

	// Derive deterministic compile cache key from toolchain, isolation mode, protocol, runtime, and file digests.
	keyHash := sha256.New()
	fmt.Fprintf(keyHash, "pxl-checker-v1|%s|%s|%s|%s|%s|", e.toolchainHash, e.mode, protocol, runtime, testlibDir)
	for _, f := range stageFiles {
		h := f.Sha256
		if h == "" {
			h = cas.SHA256Hex(f.Bytes)
		}
		fmt.Fprintf(keyHash, "%s:%s;", f.Path, h)
	}
	compileKey := hex.EncodeToString(keyHash.Sum(nil))
	cacheDir, err := e.casStore.CompileCacheDir(compileKey)
	if err != nil {
		return nil, err
	}

	unlock := e.lockCompileKey(compileKey)
	defer unlock()

	if cached := readCachedChecker(protocol, runtime, flags, compileKey, cacheDir, entryName); cached != nil {
		e.compileHits.Add(1)
		return cached, nil
	}

	stageDir, err := os.MkdirTemp(e.casStore.TmpDir(), "checker-compile-*")
	if err != nil {
		return nil, err
	}
	defer removeAllWritable(stageDir)

	var compileOut string
	var isCE bool
	if e.mode == "linux_isolate" {
		compileOut, isCE, err = e.compileCheckerInIsolate(ctx, runtime, stageFiles, cppSources, entryName, testlibDir, stageDir)
	} else {
		compileOut, isCE, err = e.compileCheckerInProcessDev(ctx, runtime, stageFiles, cppSources, entryName, testlibDir, stageDir)
	}
	if err != nil {
		return nil, err
	}

	markerName := ".pxl-checker-ok"
	if isCE {
		markerName = ".pxl-checker-ce"
	}
	if err := os.WriteFile(filepath.Join(stageDir, markerName), []byte(compileOut), 0o600); err != nil {
		return nil, fmt.Errorf("write checker compile marker: %w", err)
	}
	if !isCE {
		if err := cas.PinCompileCacheDir(stageDir); err != nil {
			return nil, fmt.Errorf("pin compiled checker cache dir: %w", err)
		}
	}

	_ = removeAllWritable(cacheDir)
	if renameErr := os.Rename(stageDir, cacheDir); renameErr != nil {
		if cached := readCachedChecker(protocol, runtime, flags, compileKey, cacheDir, entryName); cached != nil {
			e.compileHits.Add(1)
			return cached, nil
		}
		return nil, renameErr
	}

	e.compileMisses.Add(1)
	return &CompiledChecker{
		Protocol:      protocol,
		Runtime:       runtime,
		Flags:         flags,
		CompileKey:    compileKey,
		Dir:           cacheDir,
		EntryName:     entryName,
		CompileOutput: compileOut,
		CompileError:  isCE,
		CacheHit:      false,
	}, nil
}

func readCachedChecker(protocol, runtime string, flags []string, compileKey, cacheDir, entryName string) *CompiledChecker {
	okMarker := filepath.Join(cacheDir, ".pxl-checker-ok")
	if out, err := os.ReadFile(okMarker); err == nil {
		// Self-heal pin marker on pre-existing cached checkers so PruneLRU keeps them warm all contest.
		if _, pinErr := os.Lstat(filepath.Join(cacheDir, cas.CompileCachePinnedMarker)); os.IsNotExist(pinErr) {
			_ = cas.PinCompileCacheDir(cacheDir)
		}
		now := time.Now()
		_ = os.Chtimes(okMarker, now, now)
		_ = os.Chtimes(cacheDir, now, now)
		return &CompiledChecker{
			Protocol:      protocol,
			Runtime:       runtime,
			Flags:         flags,
			CompileKey:    compileKey,
			Dir:           cacheDir,
			EntryName:     entryName,
			CompileOutput: string(out),
			CompileError:  false,
			CacheHit:      true,
		}
	}
	errMarker := filepath.Join(cacheDir, ".pxl-checker-ce")
	if out, err := os.ReadFile(errMarker); err == nil {
		now := time.Now()
		_ = os.Chtimes(errMarker, now, now)
		_ = os.Chtimes(cacheDir, now, now)
		return &CompiledChecker{
			Protocol:      protocol,
			Runtime:       runtime,
			Flags:         flags,
			CompileKey:    compileKey,
			Dir:           cacheDir,
			EntryName:     entryName,
			CompileOutput: string(out),
			CompileError:  true,
			CacheHit:      true,
		}
	}
	return nil
}

func writeCheckerSourcesToDir(baseDir string, files []CheckerFile) error {
	absBase, err := filepath.Abs(baseDir)
	if err != nil {
		return err
	}
	for _, f := range files {
		rel := filepath.FromSlash(f.Path)
		target := filepath.Join(absBase, rel)
		relCheck, err := filepath.Rel(absBase, target)
		if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
			return fmt.Errorf("checker path escaped staging directory: %q", f.Path)
		}
		parentDir := filepath.Dir(target)
		// Use 0755 so ioi/isolate's unprivileged box UID can traverse nested validator subdirectories.
		if err := os.MkdirAll(parentDir, 0o755); err != nil {
			return err
		}
		for d := parentDir; d != absBase && strings.HasPrefix(d, absBase+string(filepath.Separator)); d = filepath.Dir(d) {
			_ = os.Chmod(d, 0o755)
		}
		if err := os.WriteFile(target, f.Bytes, 0o444); err != nil {
			return err
		}
	}
	return nil
}

func (e *Engine) compileCheckerInIsolate(
	ctx context.Context,
	runtime string,
	files []CheckerFile,
	cppSources []string,
	entryName string,
	testlibDir string,
	stageDir string,
) (string, bool, error) {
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
		return "", false, fmt.Errorf("isolate --init (checker compile) failed: %w", err)
	}
	defer func() {
		_ = exec.Command(e.isolatePath, "--cg", boxFlag, "--cleanup").Run()
	}()

	workDir := filepath.Join(strings.TrimSpace(string(boxDirBytes)), "box")
	if err := writeCheckerSourcesToDir(workDir, files); err != nil {
		return "", false, err
	}

	metaFile, err := os.CreateTemp(e.casStore.TmpDir(), "iso-chk-comp-*")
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
		"--time=20",
		"--wall-time=25",
		"--cg-mem=1048576",
		"--processes=64",
		"--fsize=131072",
		"--dir=/etc/alternatives:maybe",
		"--env=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
	}
	if testlibDir != "" && runtime == "cpp" {
		args = append(args, "--dir="+testlibDir)
	}
	args = append(args, "--run", "--")

	switch runtime {
	case "cpp":
		gppArgs := []string{"/usr/bin/g++", "-std=gnu++17", "-O2", "-pipe", "-I."}
		if testlibDir != "" {
			gppArgs = append(gppArgs, "-I"+testlibDir)
		}
		gppArgs = append(gppArgs, "-o", entryName)
		for _, src := range cppSources {
			gppArgs = append(gppArgs, "./"+src)
		}
		args = append(args, gppArgs...)
	case "python":
		args = append(args, "/usr/bin/python3", "-m", "py_compile", "./"+entryName)
	default:
		return "", false, fmt.Errorf("unsupported checker runtime %q", runtime)
	}

	compCtx, cancel := context.WithTimeout(ctx, 27*time.Second)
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
		return "", false, fmt.Errorf("isolate checker compiler internal failure: %s (%v)", meta.message, runErr)
	}
	output := combined.String()
	// Transient timeouts or signals/OOM return a non-nil error so we never poison `.pxl-checker-ce`.
	if meta.status == "TO" {
		return "", false, errors.New("custom checker compilation timed out")
	}
	if meta.status == "SG" || meta.cgOomKilled {
		return "", false, fmt.Errorf("custom checker compiler killed (signal %d / OOM)", meta.exitSig)
	}
	if runErr != nil || meta.exitCode != 0 || meta.status == "RE" {
		return output, true, nil
	}

	switch runtime {
	case "cpp":
		if err := copyRegularNoFollow(filepath.Join(workDir, entryName), filepath.Join(stageDir, entryName), 0o555); err != nil {
			return "", false, fmt.Errorf("stage compiled checker binary: %w", err)
		}
	case "python":
		if err := writeCheckerSourcesToDir(stageDir, files); err != nil {
			return "", false, err
		}
	}
	return output, false, nil
}

func (e *Engine) compileCheckerInProcessDev(
	ctx context.Context,
	runtime string,
	files []CheckerFile,
	cppSources []string,
	entryName string,
	testlibDir string,
	stageDir string,
) (string, bool, error) {
	if err := writeCheckerSourcesToDir(stageDir, files); err != nil {
		return "", false, err
	}

	compCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()

	var cmd *exec.Cmd
	switch runtime {
	case "cpp":
		args := []string{"-std=gnu++17", "-O2", "-pipe", "-I."}
		if testlibDir != "" {
			args = append(args, "-I"+testlibDir)
		}
		args = append(args, "-o", filepath.Join(stageDir, entryName))
		for _, src := range cppSources {
			args = append(args, "."+string(filepath.Separator)+filepath.FromSlash(src))
		}
		cmd = exec.CommandContext(compCtx, e.tools.Gpp, args...)
	case "python":
		cmd = exec.CommandContext(compCtx, e.tools.Python, "-m", "py_compile", "."+string(filepath.Separator)+filepath.FromSlash(entryName))
	default:
		return "", false, fmt.Errorf("unsupported checker runtime %q", runtime)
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
		return "", false, errors.New("custom checker compilation timed out")
	}
	if runErr != nil {
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) && exitErr.ExitCode() > 0 {
			return output, true, nil
		}
		return "", false, runErr
	}
	if runtime == "cpp" {
		_ = os.Chmod(filepath.Join(stageDir, entryName), 0o555)
	}
	return output, false, nil
}

// RunCustomChecker executes a compiled custom validator safely inside ioi/isolate (or process_dev)
// and translates its exit code + diagnostic message into AC / WA / JUDGE_ERROR.
func (e *Engine) RunCustomChecker(
	ctx context.Context,
	chk *CompiledChecker,
	inPath, outPath, ansPath string,
) (*CheckerExecResult, error) {
	if chk == nil {
		return nil, errors.New("CompiledChecker is nil")
	}
	if chk.CompileError {
		return &CheckerExecResult{
			Verdict: "JUDGE_ERROR",
			Message: "custom checker failed to compile",
		}, nil
	}
	if e.casStore != nil && chk.Dir != "" {
		e.casStore.AcquireCompileDir(chk.Dir)
		defer e.casStore.ReleaseCompileDir(chk.Dir)
	}
	if e.mode == "linux_isolate" {
		return e.runCustomCheckerIsolate(ctx, chk, inPath, outPath, ansPath)
	}
	return e.runCustomCheckerProcessDev(ctx, chk, inPath, outPath, ansPath)
}

func (e *Engine) runCustomCheckerIsolate(
	ctx context.Context,
	chk *CompiledChecker,
	inPath, outPath, ansPath string,
) (*CheckerExecResult, error) {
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
		return nil, fmt.Errorf("isolate --init (checker) failed: %w", err)
	}
	defer func() {
		_ = exec.Command(e.isolatePath, "--cg", boxFlag, "--cleanup").Run()
	}()

	workDir := filepath.Join(strings.TrimSpace(string(boxDirBytes)), "box")
	if err := stageCheckerIntoDir(chk, workDir); err != nil {
		return nil, err
	}

	// Stage testcase in/out/ans into a dedicated host directory bind-mounted read-only into /data
	// so the checker can never read any other CAS objects or host files and cannot modify CAS blobs.
	// Use os.RemoveAll (NEVER chmod walk) so hardlinked 0444 CAS inodes are never stripped of world-read!
	roDir, err := os.MkdirTemp(e.casStore.TmpDir(), "chk-data-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(roDir)
	_ = os.Chmod(roDir, 0o755)
	if err := hardlinkOrCopy(inPath, filepath.Join(roDir, "in.txt"), 0o444); err != nil {
		return nil, fmt.Errorf("stage checker input: %w", err)
	}
	if err := hardlinkOrCopy(ansPath, filepath.Join(roDir, "ans.txt"), 0o444); err != nil {
		return nil, fmt.Errorf("stage checker answer: %w", err)
	}
	if chk.Protocol == "testlib" {
		if err := hardlinkOrCopy(outPath, filepath.Join(roDir, "out.txt"), 0o444); err != nil {
			return nil, fmt.Errorf("stage checker output: %w", err)
		}
	}

	// Keep feedback directory OUTSIDE writable workDir and bind-mount it into /feedback:rw so
	// a malicious validator cannot replace the directory itself with a symlink to host files.
	feedbackHostDir := ""
	if chk.Protocol == "icpc" {
		var fbErr error
		feedbackHostDir, fbErr = os.MkdirTemp(e.casStore.TmpDir(), "chk-fb-*")
		if fbErr != nil {
			return nil, fbErr
		}
		defer os.RemoveAll(feedbackHostDir)
		_ = os.Chmod(feedbackHostDir, 0o777)
	}

	metaFile, err := os.CreateTemp(e.casStore.TmpDir(), "iso-chk-meta-*")
	if err != nil {
		return nil, err
	}
	metaPath := metaFile.Name()
	_ = metaFile.Close()
	defer os.Remove(metaPath)

	procs := "4"
	if chk.Runtime == "python" {
		procs = "8"
	}
	args := []string{
		"--cg",
		boxFlag,
		"--silent",
		"--meta=" + metaPath,
		fmt.Sprintf("--time=%d", CheckerTimeLimitSec),
		"--extra-time=0.5",
		fmt.Sprintf("--wall-time=%d", CheckerWallLimitSec),
		fmt.Sprintf("--cg-mem=%d", CheckerMemoryLimitKb),
		"--processes=" + procs,
		"--fsize=16384",
		"--dir=/etc/alternatives:maybe",
		"--dir=/data=" + roDir,
	}
	if feedbackHostDir != "" {
		args = append(args, "--dir=/feedback="+feedbackHostDir+":rw")
	}
	args = append(args, "--run", "--")

	var progCmd []string
	if chk.Runtime == "cpp" {
		progCmd = []string{"./" + chk.EntryName}
	} else {
		progCmd = []string{"/usr/bin/python3", "-B", chk.EntryName}
	}
	if chk.Protocol == "testlib" {
		progCmd = append(progCmd, "/data/in.txt", "/data/out.txt", "/data/ans.txt")
	} else {
		progCmd = append(progCmd, "/data/in.txt", "/data/ans.txt", "/feedback/")
		progCmd = append(progCmd, chk.Flags...)
	}
	args = append(args, progCmd...)

	runCtx, cancel := context.WithTimeout(ctx, time.Duration(CheckerWallLimitSec+5)*time.Second)
	defer cancel()

	cmd := exec.CommandContext(runCtx, e.isolatePath, args...)
	if chk.Protocol == "icpc" {
		outF, openErr := os.Open(outPath)
		if openErr != nil {
			return nil, openErr
		}
		defer outF.Close()
		cmd.Stdin = outF
	}
	stdoutBuf := &limitedBuffer{max: MaxCheckerMessageBytes}
	stderrBuf := &limitedBuffer{max: MaxCheckerMessageBytes}
	cmd.Stdout = stdoutBuf
	cmd.Stderr = stderrBuf

	runErr := cmd.Run()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	meta, metaOk := parseIsolateMeta(metaPath)
	if !metaOk || meta.status == "XX" {
		return nil, fmt.Errorf("isolate checker internal error: %s (%v)", meta.message, runErr)
	}
	if meta.status == "TO" {
		return &CheckerExecResult{
			Verdict:  "JUDGE_ERROR",
			Message:  "custom checker timed out",
			ExitCode: meta.exitCode,
		}, nil
	}
	if meta.status == "SG" || meta.cgOomKilled {
		return &CheckerExecResult{
			Verdict:  "JUDGE_ERROR",
			Message:  fmt.Sprintf("custom checker crashed (signal %d / OOM)", meta.exitSig),
			ExitCode: meta.exitCode,
		}, nil
	}

	feedbackMsg := ""
	if chk.Protocol == "icpc" {
		feedbackMsg = readBoundedFeedbackFile(feedbackHostDir, "judgemessage.txt", MaxCheckerMessageBytes)
	}
	return interpretCheckerExit(chk.Protocol, meta.exitCode, feedbackMsg, stderrBuf.String(), stdoutBuf.String()), nil
}

func (e *Engine) runCustomCheckerProcessDev(
	ctx context.Context,
	chk *CompiledChecker,
	inPath, outPath, ansPath string,
) (*CheckerExecResult, error) {
	runCtx, cancel := context.WithTimeout(ctx, time.Duration(CheckerTimeLimitSec)*time.Second)
	defer cancel()

	feedbackDir := ""
	if chk.Protocol == "icpc" {
		var err error
		feedbackDir, err = os.MkdirTemp(e.casStore.TmpDir(), "chk-fb-*")
		if err != nil {
			return nil, err
		}
		defer removeAllWritable(feedbackDir)
	}

	var cmd *exec.Cmd
	entryAbs := filepath.Join(chk.Dir, filepath.FromSlash(chk.EntryName))
	if chk.Protocol == "testlib" {
		if chk.Runtime == "cpp" {
			cmd = exec.CommandContext(runCtx, entryAbs, inPath, outPath, ansPath)
		} else {
			cmd = exec.CommandContext(runCtx, e.tools.Python, "-B", entryAbs, inPath, outPath, ansPath)
		}
	} else {
		feedbackArg := feedbackDir + string(filepath.Separator)
		cmdArgs := make([]string, 0, 5+len(chk.Flags))
		if chk.Runtime == "cpp" {
			cmdArgs = append(cmdArgs, inPath, ansPath, feedbackArg)
			cmdArgs = append(cmdArgs, chk.Flags...)
			cmd = exec.CommandContext(runCtx, entryAbs, cmdArgs...)
		} else {
			cmdArgs = append(cmdArgs, "-B", entryAbs, inPath, ansPath, feedbackArg)
			cmdArgs = append(cmdArgs, chk.Flags...)
			cmd = exec.CommandContext(runCtx, e.tools.Python, cmdArgs...)
		}
		outF, openErr := os.Open(outPath)
		if openErr != nil {
			return nil, openErr
		}
		defer outF.Close()
		cmd.Stdin = outF
	}
	cmd.Dir = chk.Dir
	toolchain.ApplyEnv(cmd, e.tools.Gpp, e.tools.Javac, e.tools.Java, e.tools.Python)
	prepareCmdForGroupKill(cmd)

	stdoutBuf := &limitedBuffer{max: MaxCheckerMessageBytes}
	stderrBuf := &limitedBuffer{max: MaxCheckerMessageBytes}
	cmd.Stdout = stdoutBuf
	cmd.Stderr = stderrBuf

	runErr := runWithProcessGroupKill(runCtx, cmd)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if runCtx.Err() == context.DeadlineExceeded {
		return &CheckerExecResult{
			Verdict:  "JUDGE_ERROR",
			Message:  "custom checker timed out",
			ExitCode: 124,
		}, nil
	}

	exitCode := 0
	if runErr != nil {
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) {
			exitCode = exitErr.ExitCode()
		} else {
			return nil, fmt.Errorf("custom checker exec failed: %w", runErr)
		}
	}

	feedbackMsg := ""
	if chk.Protocol == "icpc" {
		feedbackMsg = readBoundedFeedbackFile(feedbackDir, "judgemessage.txt", MaxCheckerMessageBytes)
	}
	return interpretCheckerExit(chk.Protocol, exitCode, feedbackMsg, stderrBuf.String(), stdoutBuf.String()), nil
}

func interpretCheckerExit(protocol string, exitCode int, feedbackMsg, stderrMsg, stdoutMsg string) *CheckerExecResult {
	msg := strings.TrimSpace(feedbackMsg)
	if msg == "" {
		msg = strings.TrimSpace(stderrMsg)
	}
	if msg == "" {
		msg = strings.TrimSpace(stdoutMsg)
	}
	if len(msg) > 300 {
		cut := 300
		for cut > 0 && !utf8.RuneStart(msg[cut]) {
			cut--
		}
		msg = msg[:cut]
	}

	if protocol == "testlib" {
		switch exitCode {
		case 0:
			return &CheckerExecResult{Verdict: "AC", Message: msg, ExitCode: exitCode}
		case 1, 2: // _wa = 1, _pe = 2 (mapped to WA in ICPC)
			return &CheckerExecResult{Verdict: "WA", Message: msg, ExitCode: exitCode}
		default: // _fail = 3, crash, or unexpected exit
			if msg == "" {
				msg = fmt.Sprintf("testlib checker failed with exit code %d", exitCode)
			}
			return &CheckerExecResult{Verdict: "JUDGE_ERROR", Message: msg, ExitCode: exitCode}
		}
	}

	// Standard ICPC / Kattis / DOMjudge output validator protocol: 42 = AC, 43 = WA, other = JUDGE_ERROR.
	switch exitCode {
	case 42:
		return &CheckerExecResult{Verdict: "AC", Message: msg, ExitCode: exitCode}
	case 43:
		return &CheckerExecResult{Verdict: "WA", Message: msg, ExitCode: exitCode}
	default:
		if msg == "" {
			msg = fmt.Sprintf("ICPC output validator exited with unexpected code %d", exitCode)
		}
		return &CheckerExecResult{Verdict: "JUDGE_ERROR", Message: msg, ExitCode: exitCode}
	}
}

func stageCheckerIntoDir(chk *CompiledChecker, dstDir string) error {
	if chk.Runtime == "cpp" {
		return hardlinkOrCopy(
			filepath.Join(chk.Dir, chk.EntryName),
			filepath.Join(dstDir, chk.EntryName),
			0o555,
		)
	}
	return filepath.WalkDir(chk.Dir, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(chk.Dir, p)
		if err != nil || rel == "." {
			return err
		}
		if strings.HasPrefix(d.Name(), ".pxl-checker-") {
			return nil
		}
		dst := filepath.Join(dstDir, rel)
		if d.IsDir() {
			if err := os.MkdirAll(dst, 0o755); err != nil {
				return err
			}
			_ = os.Chmod(dst, 0o755)
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		return hardlinkOrCopy(p, dst, 0o444)
	})
}

// readBoundedFeedbackFile opens `name` strictly beneath `dir` via Go 1.24 os.OpenRoot (rejecting
// symlinks and path escapes at the kernel level without Lstat->Open TOCTOU races) and reads up to maxBytes.
func readBoundedFeedbackFile(dir, name string, maxBytes int) string {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return ""
	}
	defer root.Close()
	f, err := root.Open(name)
	if err != nil {
		return ""
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	buf := make([]byte, maxBytes)
	n, _ := f.Read(buf)
	return string(buf[:n])
}

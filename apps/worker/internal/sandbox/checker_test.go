package sandbox

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
)

func TestCustomCheckerTestlibProtocolAndCompileCache(t *testing.T) {
	store, err := cas.Open(t.TempDir(), 32*1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	eng, err := NewEngine(store, "process", 2)
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}

	// Minimal testlib.h stub + multiple-answer checker: accepts any pair (a, b) with a + b == N.
	testlibStub := `
#pragma once
#include <cstdio>
#include <cstdlib>
inline void registerTestlibCmd(int, char**) {}
`
	checkerCpp := `
#include <fstream>
#include <iostream>
#include "testlib.h"
int main(int argc, char* argv[]) {
    registerTestlibCmd(argc, argv);
    if (argc < 4) return 3;
    std::ifstream fin(argv[1]), fout(argv[2]), fans(argv[3]);
    long long n = 0, a = 0, b = 0;
    if (!(fin >> n)) { std::cerr << "bad input\n"; return 3; }
    if (!(fout >> a >> b)) { std::cerr << "expected two integers\n"; return 2; }
    if (a + b == n) { std::cerr << "ok: sum matches\n"; return 0; }
    if (a == -999) { std::cerr << "jury failure\n"; return 3; }
    std::cerr << "wrong sum " << (a + b) << " != " << n << "\n";
    return 1;
}
`
	spec := CustomCheckerSpec{
		Files: []CheckerFile{
			{Path: "checker/checker.cpp", Sha256: cas.SHA256Hex([]byte(checkerCpp)), Bytes: []byte(checkerCpp)},
			{Path: "checker/testlib.h", Sha256: cas.SHA256Hex([]byte(testlibStub)), Bytes: []byte(testlibStub)},
		},
	}

	ctx := context.Background()
	compiled, err := eng.CompileCustomChecker(ctx, spec)
	if err != nil {
		t.Fatalf("CompileCustomChecker: %v", err)
	}
	if compiled.CompileError {
		t.Fatalf("unexpected checker compile error: %s", compiled.CompileOutput)
	}
	if compiled.Protocol != "testlib" || compiled.CacheHit {
		t.Fatalf("expected protocol=testlib cacheHit=false, got protocol=%q cacheHit=%v", compiled.Protocol, compiled.CacheHit)
	}
	pinPath := filepath.Join(compiled.Dir, cas.CompileCachePinnedMarker)
	if info, statErr := os.Lstat(pinPath); statErr != nil || !info.Mode().IsRegular() {
		t.Fatalf("expected compiled custom checker to write %s marker: err=%v", cas.CompileCachePinnedMarker, statErr)
	}

	// Removing .pxl-pinned and reading from cache must self-heal the pin marker.
	_ = os.Remove(pinPath)
	// Second compile with identical files MUST hit compile cache and re-create .pxl-pinned.
	compiled2, err := eng.CompileCustomChecker(ctx, spec)
	if err != nil || !compiled2.CacheHit {
		t.Fatalf("expected compile cache hit on second call: hit=%v err=%v", compiled2 != nil && compiled2.CacheHit, err)
	}
	if _, statErr := os.Lstat(pinPath); statErr != nil {
		t.Fatalf("expected readCachedChecker to self-heal %s marker: err=%v", cas.CompileCachePinnedMarker, statErr)
	}

	// Untrusted archive containing a forged .pxl-pinned file that fails to compile must NOT leave .pxl-pinned in cacheDir.
	brokenSpec := CustomCheckerSpec{
		Files: []CheckerFile{
			{Path: "checker/checker.cpp", Bytes: []byte("int main( { broken syntax")},
			{Path: "checker/" + cas.CompileCachePinnedMarker, Bytes: []byte("forged")},
		},
	}
	brokenCompiled, err := eng.CompileCustomChecker(ctx, brokenSpec)
	if err != nil || !brokenCompiled.CompileError {
		t.Fatalf("expected CE for broken checker, got compiled=%+v err=%v", brokenCompiled, err)
	}
	if _, statErr := os.Lstat(filepath.Join(brokenCompiled.Dir, cas.CompileCachePinnedMarker)); !os.IsNotExist(statErr) {
		t.Fatalf("expected forged %s marker to be stripped on failed checker compile", cas.CompileCachePinnedMarker)
	}

	tmp := t.TempDir()
	inPath := filepath.Join(tmp, "in.txt")
	ansPath := filepath.Join(tmp, "ans.txt")
	_ = os.WriteFile(inPath, []byte("10\n"), 0o600)
	_ = os.WriteFile(ansPath, []byte("5 5\n"), 0o600)

	// 1. Alternative valid answer (3 + 7 == 10, different from jury "5 5") -> AC!
	outAC := filepath.Join(tmp, "out_ac.txt")
	_ = os.WriteFile(outAC, []byte("3 7\n"), 0o600)
	resAC, err := eng.RunCustomChecker(ctx, compiled, inPath, outAC, ansPath)
	if err != nil || resAC.Verdict != "AC" {
		t.Fatalf("expected AC for alternative valid answer, got res=%+v err=%v", resAC, err)
	}

	// 2. Wrong answer (1 + 2 != 10) -> WA with message.
	outWA := filepath.Join(tmp, "out_wa.txt")
	_ = os.WriteFile(outWA, []byte("1 2\n"), 0o600)
	resWA, err := eng.RunCustomChecker(ctx, compiled, inPath, outWA, ansPath)
	if err != nil || resWA.Verdict != "WA" || !strings.Contains(resWA.Message, "wrong sum") {
		t.Fatalf("expected WA with diagnostic message, got res=%+v err=%v", resWA, err)
	}

	// 3. Presentation error (exit 2) -> mapped to WA in ICPC.
	outPE := filepath.Join(tmp, "out_pe.txt")
	_ = os.WriteFile(outPE, []byte("not_numbers\n"), 0o600)
	resPE, err := eng.RunCustomChecker(ctx, compiled, inPath, outPE, ansPath)
	if err != nil || resPE.Verdict != "WA" {
		t.Fatalf("expected WA for PE exit code 2, got res=%+v err=%v", resPE, err)
	}

	// 4. Testlib FAIL (exit 3) -> JUDGE_ERROR (never silent WA).
	outFail := filepath.Join(tmp, "out_fail.txt")
	_ = os.WriteFile(outFail, []byte("-999 0\n"), 0o600)
	resFail, err := eng.RunCustomChecker(ctx, compiled, inPath, outFail, ansPath)
	if err != nil || resFail.Verdict != "JUDGE_ERROR" {
		t.Fatalf("expected JUDGE_ERROR for exit 3, got res=%+v err=%v", resFail, err)
	}
}

func TestCustomCheckerICPCProtocolAndPathTraversalRejection(t *testing.T) {
	store, err := cas.Open(t.TempDir(), 32*1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	eng, err := NewEngine(store, "process", 2)
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}

	ctx := context.Background()
	// Path traversal must be rejected upfront.
	if _, err := eng.CompileCustomChecker(ctx, CustomCheckerSpec{
		Files: []CheckerFile{{Path: "../../evil.py", Bytes: []byte("print(1)")}},
	}); err == nil {
		t.Fatal("expected path traversal rejection")
	}

	// Standard ICPC/Kattis Python validator: <in> <ans> <feedback_dir> < contestant_out, exit 42=AC, 43=WA.
	pyValidator := `
import os, sys
in_path, ans_path, fb_dir = sys.argv[1], sys.argv[2], sys.argv[3]
n = int(open(in_path).read().strip())
out = sys.stdin.read().strip().split()
if len(out) == 1 and out[0] == "CRASH":
    sys.exit(1)
if len(out) == 2 and int(out[0]) * int(out[1]) == n:
    with open(os.path.join(fb_dir, "judgemessage.txt"), "w") as f:
        f.write("valid factor pair")
    sys.exit(42)
with open(os.path.join(fb_dir, "judgemessage.txt"), "w") as f:
    f.write("product mismatch")
sys.exit(43)
`
	compiled, err := eng.CompileCustomChecker(ctx, CustomCheckerSpec{
		Protocol: "icpc",
		Files: []CheckerFile{
			{Path: "validator/validator.py", Sha256: cas.SHA256Hex([]byte(pyValidator)), Bytes: []byte(pyValidator)},
		},
	})
	if err != nil || compiled.CompileError {
		t.Fatalf("CompileCustomChecker python: err=%v out=%s", err, compiled.CompileOutput)
	}

	tmp := t.TempDir()
	inPath := filepath.Join(tmp, "in.txt")
	ansPath := filepath.Join(tmp, "ans.txt")
	_ = os.WriteFile(inPath, []byte("12\n"), 0o600)
	_ = os.WriteFile(ansPath, []byte("3 4\n"), 0o600)

	// Alternative factor pair (2 * 6 == 12) -> AC with judgemessage.txt.
	outAC := filepath.Join(tmp, "ac.txt")
	_ = os.WriteFile(outAC, []byte("2 6\n"), 0o600)
	resAC, err := eng.RunCustomChecker(ctx, compiled, inPath, outAC, ansPath)
	if err != nil || resAC.Verdict != "AC" || resAC.Message != "valid factor pair" {
		t.Fatalf("expected AC with judgemessage, got res=%+v err=%v", resAC, err)
	}

	// Wrong pair -> WA.
	outWA := filepath.Join(tmp, "wa.txt")
	_ = os.WriteFile(outWA, []byte("2 5\n"), 0o600)
	resWA, err := eng.RunCustomChecker(ctx, compiled, inPath, outWA, ansPath)
	if err != nil || resWA.Verdict != "WA" || resWA.Message != "product mismatch" {
		t.Fatalf("expected WA with judgemessage, got res=%+v err=%v", resWA, err)
	}

	// Unexpected exit code 1 -> JUDGE_ERROR.
	outCrash := filepath.Join(tmp, "crash.txt")
	_ = os.WriteFile(outCrash, []byte("CRASH\n"), 0o600)
	resCrash, err := eng.RunCustomChecker(ctx, compiled, inPath, outCrash, ansPath)
	if err != nil || resCrash.Verdict != "JUDGE_ERROR" {
		t.Fatalf("expected JUDGE_ERROR on unexpected exit 1, got res=%+v err=%v", resCrash, err)
	}
}

func TestCustomCheckerHardeningEdgeCases(t *testing.T) {
	store, err := cas.Open(t.TempDir(), 32*1024*1024)
	if err != nil {
		t.Fatalf("cas.Open: %v", err)
	}
	eng, err := NewEngine(store, "process", 2)
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}
	ctx := context.Background()

	// 1. Reject flag-prefixed filename that could inject compiler/interpreter flags.
	if _, err := eng.CompileCustomChecker(ctx, CustomCheckerSpec{
		Files: []CheckerFile{{Path: "val/-O0.cpp", Bytes: []byte("int main(){return 0;}")}},
	}); err == nil {
		t.Fatal("expected rejection of leading-dash filename")
	}

	// 2. Nested header subdirectory + pre-existing colliding `checker` file + trailing slash & validator_flags.
	header := `#pragma once
inline bool check_val(int a, int b) { return a + b == 7; }
`
	validatorCpp := `
#include <fstream>
#include <iostream>
#include <string>
#include "include/helper.h"
int main(int argc, char* argv[]) {
    if (argc < 5) return 9;
    std::string fb = argv[3];
    std::string flag = argv[4];
    int a = 0, b = 0;
    std::cin >> a >> b;
    std::ofstream msg(fb + "judgemessage.txt");
    if (flag == "strict" && check_val(a, b)) {
        msg << "nested ok";
        return 42;
    }
    msg << "nested wa";
    return 43;
}
`
	compiled, err := eng.CompileCustomChecker(ctx, CustomCheckerSpec{
		Protocol: "icpc",
		Flags:    "strict",
		Files: []CheckerFile{
			{Path: "v/checker", Sha256: cas.SHA256Hex([]byte("stale-binary")), Bytes: []byte("stale-binary")},
			{Path: "v/include/helper.h", Sha256: cas.SHA256Hex([]byte(header)), Bytes: []byte(header)},
			{Path: "v/validator.cpp", Sha256: cas.SHA256Hex([]byte(validatorCpp)), Bytes: []byte(validatorCpp)},
		},
	})
	if err != nil || compiled.CompileError {
		t.Fatalf("expected nested validator with colliding binary to compile cleanly: err=%v out=%s", err, compiled.CompileOutput)
	}

	tmp := t.TempDir()
	inPath := filepath.Join(tmp, "in.txt")
	ansPath := filepath.Join(tmp, "ans.txt")
	outPath := filepath.Join(tmp, "out.txt")
	_ = os.WriteFile(inPath, []byte("7\n"), 0o600)
	_ = os.WriteFile(ansPath, []byte("3 4\n"), 0o600)
	_ = os.WriteFile(outPath, []byte("2 5\n"), 0o600)

	res, err := eng.RunCustomChecker(ctx, compiled, inPath, outPath, ansPath)
	if err != nil || res.Verdict != "AC" || res.Message != "nested ok" {
		t.Fatalf("expected AC with trailing-slash feedback & flag forwarding, got res=%+v err=%v", res, err)
	}

	// 3. Verify shared read-only (0444) CAS blobs keep world-read permissions across concurrent checker runs.
	inHash, err := store.Put([]byte("7\n"), "")
	if err != nil {
		t.Fatalf("store.Put in: %v", err)
	}
	ansHash, err := store.Put([]byte("3 4\n"), "")
	if err != nil {
		t.Fatalf("store.Put ans: %v", err)
	}
	casIn, _ := store.ObjectPath(inHash)
	casAns, _ := store.ObjectPath(ansHash)
	for i := 0; i < 4; i++ {
		r, rErr := eng.RunCustomChecker(ctx, compiled, casIn, outPath, casAns)
		if rErr != nil || r.Verdict != "AC" {
			t.Fatalf("run %d expected AC, got res=%+v err=%v", i, r, rErr)
		}
	}
	for _, p := range []string{casIn, casAns} {
		info, sErr := os.Stat(p)
		if sErr != nil {
			t.Fatalf("stat %s: %v", p, sErr)
		}
		if info.Mode().Perm()&0o444 != 0o444 {
			t.Fatalf("expected CAS blob %s to retain 0444 read permissions, got %o", p, info.Mode().Perm())
		}
	}
}

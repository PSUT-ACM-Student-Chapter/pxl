package cas

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStorePutGetAndBatchUnpack(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	data := []byte("1 2 3\n4 5 6\n")
	h, err := store.Put(data, "")
	if err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if !store.Has(h) {
		t.Fatalf("expected Has(%s) == true", h)
	}
	got, err := store.Get(h)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatalf("Get mismatch: got %q err %v", got, err)
	}

	// Reject mismatched hash
	if _, err := store.Put([]byte("tampered"), h); err == nil {
		t.Fatal("expected hash mismatch error")
	}

	// Reject path traversal
	if _, err := store.ObjectPath("../../etc/passwd"); err == nil {
		t.Fatal("expected path traversal rejection")
	}

	// Build a gzipped binary batch matching Arena's 36-byte header format ([32B hash][4B BE uint32 len])
	b2 := []byte("hello world")
	h2 := SHA256Hex(b2)
	rawHash, _ := hex.DecodeString(h2)
	var frame bytes.Buffer
	frame.Write(rawHash)
	var lenBuf [4]byte
	binary.BigEndian.PutUint32(lenBuf[:], uint32(len(b2)))
	frame.Write(lenBuf[:])
	frame.Write(b2)

	var gz bytes.Buffer
	zw := gzip.NewWriter(&gz)
	_, _ = zw.Write(frame.Bytes())
	_ = zw.Close()

	n, err := store.UnpackBatch(gz.Bytes(), "gzip")
	if err != nil || n != 1 {
		t.Fatalf("UnpackBatch gzip failed: n=%d err=%v", n, err)
	}
	got2, err := store.Get(h2)
	if err != nil || !bytes.Equal(got2, b2) {
		t.Fatalf("batch Get mismatch: %q %v", got2, err)
	}

	// Verify uncompressed "none" encoding is accepted cleanly
	nNone, err := store.UnpackBatch(frame.Bytes(), "none")
	if err != nil || nNone != 1 {
		t.Fatalf("UnpackBatch none failed: n=%d err=%v", nNone, err)
	}
}

func TestEncodeHaveBitset(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	h0, _ := store.Put([]byte("blob-0"), "")
	h1 := SHA256Hex([]byte("blob-1-missing"))
	h2, _ := store.Put([]byte("blob-2"), "")
	h3 := SHA256Hex([]byte("blob-3-missing"))
	h4 := SHA256Hex([]byte("blob-4-missing"))
	h5 := SHA256Hex([]byte("blob-5-missing"))
	h6 := SHA256Hex([]byte("blob-6-missing"))
	h7 := SHA256Hex([]byte("blob-7-missing"))
	h8, _ := store.Put([]byte("blob-8"), "")

	ordered := []string{h0, h1, h2, h3, h4, h5, h6, h7, h8}
	bits, allPresent := store.EncodeHaveBitset(ordered)
	if allPresent {
		t.Fatal("expected allPresent=false when blobs are missing")
	}
	if len(bits) != 2 {
		t.Fatalf("expected 2 bitset bytes for 9 hashes, got %d", len(bits))
	}
	// Bit 0 (h0) + bit 2 (h2) => 0b00000101 = 5; bit 8 => byte[1] bit 0 => 1
	if bits[0] != 0x05 || bits[1] != 0x01 {
		t.Fatalf("unexpected bitset bytes: got [%#x, %#x], want [0x05, 0x01]", bits[0], bits[1])
	}

	// Only cached hashes -> allPresent=true
	bitsAll, allNow := store.EncodeHaveBitset([]string{h0, h2, h8})
	if !allNow || len(bitsAll) != 1 || bitsAll[0] != 0x07 {
		t.Fatalf("expected allPresent=true and [0x07], got all=%v bits=%x", allNow, bitsAll)
	}
}

func TestPruneLRUEvictsOldestCompileCacheAndObjects(t *testing.T) {
	dir := t.TempDir()
	// 4096B total cap -> 1024B compile-cache budget
	store, err := Open(dir, 4096)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	oldTime := time.Now().Add(-30 * time.Minute)
	veryOldTmp := time.Now().Add(-2 * time.Hour)

	// 1. Seed two CAS objects: backdate hOld >10m ago on disk and re-open store to hydrate historical mtimes.
	hOld, _ := store.Put(bytes.Repeat([]byte("a"), 2800), "")
	hNew, _ := store.Put(bytes.Repeat([]byte("b"), 2800), "")
	oldObjPath, _ := store.ObjectPath(hOld)
	_ = os.Chtimes(oldObjPath, oldTime, oldTime)
	store, err = Open(dir, 4096)
	if err != nil {
		t.Fatalf("Re-open failed: %v", err)
	}

	// 2. Seed two compile-cache entries exceeding 1024B budget: backdate kOld >10m, keep kHot fresh.
	kOld := SHA256Hex([]byte("old-binary"))
	kHot := SHA256Hex([]byte("hot-binary"))
	dOld, _ := store.CompileCacheDir(kOld)
	dHot, _ := store.CompileCacheDir(kHot)
	_ = os.MkdirAll(dOld, 0o700)
	_ = os.MkdirAll(dHot, 0o700)
	oldBin := filepath.Join(dOld, "main")
	hotBin := filepath.Join(dHot, "main")
	_ = os.WriteFile(oldBin, bytes.Repeat([]byte("x"), 900), 0o600)
	_ = os.WriteFile(hotBin, bytes.Repeat([]byte("y"), 900), 0o600)
	_ = os.Chtimes(oldBin, oldTime, oldTime)
	_ = os.Chtimes(dOld, oldTime, oldTime)

	// 3. Seed an orphaned stale tmp file (>1h old).
	staleTmp := filepath.Join(store.TmpDir(), "orphan.tmp")
	_ = os.WriteFile(staleTmp, []byte("tmp"), 0o600)
	_ = os.Chtimes(staleTmp, veryOldTmp, veryOldTmp)

	removed, err := store.PruneLRU()
	if err != nil {
		t.Fatalf("PruneLRU failed: %v", err)
	}
	if removed < 3 {
		t.Fatalf("expected >=3 removals (old object, old compile-cache, stale tmp), got %d", removed)
	}
	if store.Has(hOld) || !store.Has(hNew) {
		t.Fatalf("unexpected CAS object retention: hasOld=%v hasNew=%v", store.Has(hOld), store.Has(hNew))
	}
	if _, err := os.Stat(dOld); !os.IsNotExist(err) {
		t.Fatalf("expected old compile-cache dir to be evicted")
	}
	if _, err := os.Stat(hotBin); err != nil {
		t.Fatalf("expected hot compile-cache entry to survive grace window: %v", err)
	}
	if _, err := os.Stat(staleTmp); !os.IsNotExist(err) {
		t.Fatalf("expected stale tmp file to be cleaned")
	}
}

func TestStoreIndexHydrationSelfHealingAndLRUOrder(t *testing.T) {
	dir := t.TempDir()
	s1, err := Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("Open s1: %v", err)
	}
	hA, err := s1.Put(bytes.Repeat([]byte("A"), 2000), "")
	if err != nil {
		t.Fatalf("Put A: %v", err)
	}
	hB, err := s1.Put(bytes.Repeat([]byte("B"), 2000), "")
	if err != nil {
		t.Fatalf("Put B: %v", err)
	}
	// Backdate both objects >10m on disk before restart so startup hydration loads aged timestamps.
	oldTime := time.Now().Add(-30 * time.Minute)
	pA0, _ := s1.ObjectPath(hA)
	pB0, _ := s1.ObjectPath(hB)
	_ = os.Chtimes(pA0, oldTime, oldTime)
	_ = os.Chtimes(pB0, oldTime, oldTime)

	// Re-open on same directory: startup scan must hydrate both objects and total size.
	s2, err := Open(dir, 3000)
	if err != nil {
		t.Fatalf("Open s2: %v", err)
	}
	cnt, total := s2.IndexStats()
	if cnt != 2 || total != 4000 {
		t.Fatalf("expected hydrated (2, 4000), got (%d, %d)", cnt, total)
	}
	if sz, ok := s2.Size(hA); !ok || sz != 2000 {
		t.Fatalf("unexpected Size(hA): sz=%d ok=%v", sz, ok)
	}

	// Touch hA in RAM so hA is protected MRU while aged hB is evicted by PruneLRU.
	s2.Touch(hA)
	removed, err := s2.PruneLRU()
	if err != nil || removed < 1 {
		t.Fatalf("PruneLRU expected >=1 removal, got removed=%d err=%v", removed, err)
	}
	if !s2.Has(hA) || s2.Has(hB) {
		t.Fatalf("expected hA retained (MRU) and hB evicted (LRU): hasA=%v hasB=%v", s2.Has(hA), s2.Has(hB))
	}

	// External file removal: Get must self-heal the in-memory index.
	pA, _ := s2.ObjectPath(hA)
	_ = os.Chmod(pA, 0o600)
	_ = os.Remove(pA)
	if _, err := s2.Get(hA); err == nil {
		t.Fatal("expected Get error after external file deletion")
	}
	if s2.Has(hA) {
		t.Fatal("expected Get to self-heal and evict missing entry from in-memory index")
	}
}

func TestStoreStreamingUnpackBatchReader(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	b1 := []byte("streaming payload one")
	b2 := bytes.Repeat([]byte("Z"), 96*1024) // spans multiple 32 KiB copy buffers
	var raw bytes.Buffer
	var lenBuf [4]byte
	for _, b := range [][]byte{b1, b2} {
		h := SHA256Hex(b)
		rawHash, _ := hex.DecodeString(h)
		raw.Write(rawHash)
		binary.BigEndian.PutUint32(lenBuf[:], uint32(len(b)))
		raw.Write(lenBuf[:])
		raw.Write(b)
	}

	var gz bytes.Buffer
	zw := gzip.NewWriter(&gz)
	_, _ = zw.Write(raw.Bytes())
	_ = zw.Close()

	n, err := store.UnpackBatchReader(bytes.NewReader(gz.Bytes()), "gzip")
	if err != nil || n != 2 {
		t.Fatalf("UnpackBatchReader failed: n=%d err=%v", n, err)
	}
	got2, err := store.Get(SHA256Hex(b2))
	if err != nil || !bytes.Equal(got2, b2) {
		t.Fatalf("streamed blob 2 mismatch: len=%d err=%v", len(got2), err)
	}

	// Tampered frame body must fail hash verification even when streaming directly to disk.
	badFrame := append([]byte(nil), raw.Bytes()...)
	badFrame[len(badFrame)-1] ^= 0xff
	if _, err := store.UnpackBatchReader(bytes.NewReader(badFrame), "none"); err == nil {
		t.Fatal("expected hash mismatch error on tampered streamed batch")
	}
}

func TestStoreConcurrentPutAndPruneLRU(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 4096)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	payloads := make([][]byte, 12)
	for i := range payloads {
		payloads[i] = bytes.Repeat([]byte{byte('a' + i)}, 1024)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; i < 40; i++ {
			_, _ = store.pruneLRUWithAge(0)
		}
	}()

	for round := 0; round < 5; round++ {
		for _, p := range payloads {
			h, err := store.Put(p, "")
			if err != nil {
				t.Fatalf("concurrent Put failed: %v", err)
			}
			store.Touch(h)
		}
	}
	<-done

	// Every remaining indexed entry must still exist on disk (no dangling index entries).
	for _, p := range payloads {
		h := SHA256Hex(p)
		if store.Has(h) {
			if got, err := store.Get(h); err != nil || !bytes.Equal(got, p) {
				t.Fatalf("dangling or corrupt indexed entry for %s: err=%v", h, err)
			}
		}
	}
}

func TestPruneLRUPinnedBlobsAndStudentCompileTTL(t *testing.T) {
	dir := t.TempDir()
	// 4096B total cap -> 1024B compile-cache budget
	store, err := Open(dir, 4096)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	// 1. Seed three aged (>30m) CAS blobs exceeding budget: pin the oldest one and leave the others unpinned.
	hPinned, _ := store.Put(bytes.Repeat([]byte("P"), 2200), "")
	hUnpinnedOld, _ := store.Put(bytes.Repeat([]byte("U"), 2200), "")
	hRecent, _ := store.Put(bytes.Repeat([]byte("R"), 1500), "")

	t40 := time.Now().Add(-40 * time.Minute)
	t30 := time.Now().Add(-30 * time.Minute)
	pPinned, _ := store.ObjectPath(hPinned)
	pUnpinnedOld, _ := store.ObjectPath(hUnpinnedOld)
	_ = os.Chtimes(pPinned, t40, t40)
	_ = os.Chtimes(pUnpinnedOld, t30, t30)

	// Re-open to hydrate aged mtimes, then pin hPinned.
	store, err = Open(dir, 4096)
	if err != nil {
		t.Fatalf("Re-open: %v", err)
	}
	store.SetPinnedHashes([]string{hPinned, "not-a-valid-hash"})
	if got := store.PinnedCount(); got != 1 {
		t.Fatalf("expected PinnedCount()==1, got %d", got)
	}

	// 2. Seed compile-cache entries BELOW the 1024B budget:
	//    - aged student binary (7m old, >5m StudentCompileTTL) -> must be pruned even under budget
	//    - fresh student binary (1m old) -> must survive
	//    - aged pinned custom checker (40m old, .pxl-pinned) -> must survive
	kStudentOld := SHA256Hex([]byte("student-old"))
	kStudentFresh := SHA256Hex([]byte("student-fresh"))
	kCheckerPinned := SHA256Hex([]byte("checker-pinned"))

	dStudentOld, _ := store.CompileCacheDir(kStudentOld)
	dStudentFresh, _ := store.CompileCacheDir(kStudentFresh)
	dCheckerPinned, _ := store.CompileCacheDir(kCheckerPinned)
	for _, d := range []string{dStudentOld, dStudentFresh, dCheckerPinned} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatalf("MkdirAll(%s): %v", d, err)
		}
	}

	fStudentOld := filepath.Join(dStudentOld, "main")
	fStudentFresh := filepath.Join(dStudentFresh, "main")
	fCheckerBin := filepath.Join(dCheckerPinned, "checker")
	_ = os.WriteFile(fStudentOld, bytes.Repeat([]byte("s"), 200), 0o600)
	_ = os.WriteFile(fStudentFresh, bytes.Repeat([]byte("f"), 200), 0o600)
	_ = os.WriteFile(fCheckerBin, bytes.Repeat([]byte("c"), 200), 0o600)
	if err := PinCompileCacheDir(dCheckerPinned); err != nil {
		t.Fatalf("PinCompileCacheDir: %v", err)
	}

	t7 := time.Now().Add(-7 * time.Minute)
	_ = os.Chtimes(fStudentOld, t7, t7)
	_ = os.Chtimes(dStudentOld, t7, t7)

	_ = os.Chtimes(fCheckerBin, t40, t40)
	_ = os.Chtimes(filepath.Join(dCheckerPinned, CompileCachePinnedMarker), t40, t40)
	_ = os.Chtimes(dCheckerPinned, t40, t40)

	removed, err := store.PruneLRU()
	if err != nil {
		t.Fatalf("PruneLRU: %v", err)
	}
	if removed < 2 {
		t.Fatalf("expected >=2 removals (unpinned old CAS blob + aged student binary), got %d", removed)
	}
	if !store.Has(hPinned) {
		t.Fatalf("expected pinned active-contest CAS blob to survive PruneLRU")
	}
	if store.Has(hUnpinnedOld) {
		t.Fatalf("expected unpinned aged CAS blob to be evicted")
	}
	if !store.Has(hRecent) {
		t.Fatalf("expected recent CAS blob to survive")
	}
	if _, err := os.Stat(dStudentOld); !os.IsNotExist(err) {
		t.Fatalf("expected unpinned student binary older than 5m to be pruned even under compile budget")
	}
	if _, err := os.Stat(fStudentFresh); err != nil {
		t.Fatalf("expected fresh student binary (<5m) to survive: %v", err)
	}
	if _, err := os.Stat(fCheckerBin); err != nil {
		t.Fatalf("expected .pxl-pinned custom checker to survive PruneLRU: %v", err)
	}

	// Clearing pins allows hPinned to be evicted once contest ends (seed another fresh blob so store is over 4096B).
	store.SetPinnedHashes(nil)
	if store.PinnedCount() != 0 {
		t.Fatalf("expected PinnedCount()==0 after clearing")
	}
	_, _ = store.Put(bytes.Repeat([]byte("N"), 1200), "")
	if _, err := store.PruneLRU(); err != nil {
		t.Fatalf("PruneLRU after unpin: %v", err)
	}
	if store.Has(hPinned) {
		t.Fatalf("expected previously pinned CAS blob to be evicted once pins are cleared")
	}
}

func TestPruneLRUOverBudgetCompileCacheAndIdlePinnedChecker(t *testing.T) {
	dir := t.TempDir()
	// 4096B total cap -> 1024B compile-cache budget
	store, err := Open(dir, 4096)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	// 1. Over-budget unpinned binary aged 4m (<5m StudentCompileTTL, >3m OverBudgetCompileMinAge) must be evicted in Pass 2.
	kMidAge := SHA256Hex([]byte("student-4m-overbudget"))
	kActive := SHA256Hex([]byte("student-1m-active"))
	kStalePinned := SHA256Hex([]byte("checker-stale-30h"))
	kWarmPinned := SHA256Hex([]byte("checker-warm-2h"))

	dMidAge, _ := store.CompileCacheDir(kMidAge)
	dActive, _ := store.CompileCacheDir(kActive)
	dStalePinned, _ := store.CompileCacheDir(kStalePinned)
	dWarmPinned, _ := store.CompileCacheDir(kWarmPinned)
	for _, d := range []string{dMidAge, dActive, dStalePinned, dWarmPinned} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatalf("MkdirAll(%s): %v", d, err)
		}
	}

	fMidAge := filepath.Join(dMidAge, "main")
	fActive := filepath.Join(dActive, "main")
	fStalePinned := filepath.Join(dStalePinned, "checker")
	fWarmPinned := filepath.Join(dWarmPinned, "checker")
	_ = os.WriteFile(fMidAge, bytes.Repeat([]byte("m"), 800), 0o600)
	_ = os.WriteFile(fActive, bytes.Repeat([]byte("a"), 800), 0o600)
	_ = os.WriteFile(fStalePinned, bytes.Repeat([]byte("s"), 200), 0o600)
	_ = os.WriteFile(fWarmPinned, bytes.Repeat([]byte("w"), 200), 0o600)
	_ = PinCompileCacheDir(dStalePinned)
	_ = PinCompileCacheDir(dWarmPinned)

	t4m := time.Now().Add(-4 * time.Minute)
	_ = os.Chtimes(fMidAge, t4m, t4m)
	_ = os.Chtimes(dMidAge, t4m, t4m)

	t30h := time.Now().Add(-30 * time.Hour)
	_ = os.Chtimes(fStalePinned, t30h, t30h)
	_ = os.Chtimes(filepath.Join(dStalePinned, CompileCachePinnedMarker), t30h, t30h)
	_ = os.Chtimes(dStalePinned, t30h, t30h)

	t2h := time.Now().Add(-2 * time.Hour)
	_ = os.Chtimes(fWarmPinned, t2h, t2h)
	_ = os.Chtimes(filepath.Join(dWarmPinned, CompileCachePinnedMarker), t2h, t2h)
	_ = os.Chtimes(dWarmPinned, t2h, t2h)

	removed, err := store.PruneLRU()
	if err != nil {
		t.Fatalf("PruneLRU: %v", err)
	}
	if removed < 2 {
		t.Fatalf("expected >=2 removals (4m over-budget student binary + 30h idle pinned checker), got %d", removed)
	}
	if _, err := os.Stat(dMidAge); !os.IsNotExist(err) {
		t.Fatalf("expected 4m unpinned binary to be evicted when compile-cache exceeds budget")
	}
	if _, err := os.Stat(fActive); err != nil {
		t.Fatalf("expected <3m active student binary to survive: %v", err)
	}
	if _, err := os.Stat(dStalePinned); !os.IsNotExist(err) {
		t.Fatalf("expected >24h idle pinned checker to be reclaimed")
	}
	if _, err := os.Stat(fWarmPinned); err != nil {
		t.Fatalf("expected 2h warm pinned checker to survive: %v", err)
	}
}



package cas

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	MaxBatchBytes            = 64 * 1024 * 1024 // 64 MiB uncompressed safety ceiling per batch
	MaxObjectBytes           = 32 * 1024 * 1024 // 32 MiB max single testcase/blob
	DefaultMaxBytes          = 4 * 1024 * 1024 * 1024
	CompileCachePinnedMarker = ".pxl-pinned"
	StudentCompileTTL        = 5 * time.Minute
	OverBudgetCompileMinAge  = 3 * time.Minute // above 180s max job runtime cap
	PinnedCompileTTL         = 24 * time.Hour  // keeps active contest checkers warm; reclaims old contests
)

// Digest is a compact 32-byte SHA-256 key (half the memory of a 64-char hex string, zero GC pointers).
type Digest [32]byte

// Hex returns the canonical lowercase 64-char hexadecimal representation of d.
func (d Digest) Hex() string {
	return hex.EncodeToString(d[:])
}

// ParseDigest validates a lowercase 64-char hex SHA-256 digest and decodes it into a stack-allocated Digest.
func ParseDigest(h string) (Digest, bool) {
	var d Digest
	if len(h) != 64 {
		return d, false
	}
	for i := 0; i < 32; i++ {
		hi, ok1 := hexNibble(h[i*2])
		lo, ok2 := hexNibble(h[i*2+1])
		if !ok1 || !ok2 {
			return Digest{}, false
		}
		d[i] = (hi << 4) | lo
	}
	return d, true
}

func hexNibble(c byte) (byte, bool) {
	switch {
	case c >= '0' && c <= '9':
		return c - '0', true
	case c >= 'a' && c <= 'f':
		return c - 'a' + 10, true
	default:
		return 0, false
	}
}

// casEntry is an intrusive doubly-linked list node stored in Store.index.
type casEntry struct {
	digest       Digest
	size         int64
	lastTouched  time.Time
	touchedInMem bool
	prev         *casEntry
	next         *casEntry
}

// Store manages an immutable, self-verifying Git-style local Content-Addressable Store
// with an in-memory [32]byte index + O(1) doubly-linked-list LRU and a derived local
// compile cache on plain OS filesystems (no FUSE/NFS).
type Store struct {
	rootDir         string
	objectsRoot     string
	tmpDir          string
	compileCacheDir string
	maxBytes        int64

	diskMu     sync.Mutex // serializes object rename (Put) vs unlink (PruneLRU) without blocking warm reads
	idxMu      sync.RWMutex
	index      map[Digest]*casEntry
	pinned     map[Digest]struct{} // active-contest manifests/blobs protected from LRU eviction
	lruHead    *casEntry           // most recently used
	lruTail    *casEntry           // least recently used
	totalBytes int64

	mu           sync.RWMutex
	warmManifest []string

	activeCompileMu   sync.Mutex
	activeCompileRefs map[string]int
}

// Open initializes a local CAS directory with 0700 permissions to isolate secret testcases
// from other local OS accounts, and hydrates the in-memory [32]byte index in one startup scan.
func Open(rootDir string, maxBytes int64) (*Store, error) {
	if rootDir == "" {
		return nil, errors.New("cas rootDir cannot be empty")
	}
	abs, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, err
	}
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBytes
	}
	s := &Store{
		rootDir:           abs,
		objectsRoot:       filepath.Join(abs, "objects", "sha256"),
		tmpDir:            filepath.Join(abs, "tmp"),
		compileCacheDir:   filepath.Join(abs, "compile-cache"),
		maxBytes:          maxBytes,
		index:             make(map[Digest]*casEntry, 256),
		pinned:            make(map[Digest]struct{}),
		activeCompileRefs: make(map[string]int),
	}
	for _, d := range []string{s.rootDir, s.objectsRoot, s.tmpDir, s.compileCacheDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, fmt.Errorf("create cas dir %s: %w", d, err)
		}
	}
	if err := s.hydrateIndex(); err != nil {
		return nil, fmt.Errorf("hydrate cas index: %w", err)
	}
	return s, nil
}

// AcquireCompileDir pins a compile-cache directory in memory while a sandbox run is executing
// so background LRU pruning can never evict an artifact mid-job.
func (s *Store) AcquireCompileDir(dir string) {
	if s == nil || dir == "" {
		return
	}
	clean := filepath.Clean(dir)
	s.activeCompileMu.Lock()
	s.activeCompileRefs[clean]++
	s.activeCompileMu.Unlock()
}

// ReleaseCompileDir decrements the active refcount for a compile-cache directory.
func (s *Store) ReleaseCompileDir(dir string) {
	if s == nil || dir == "" {
		return
	}
	clean := filepath.Clean(dir)
	s.activeCompileMu.Lock()
	if n := s.activeCompileRefs[clean]; n <= 1 {
		delete(s.activeCompileRefs, clean)
	} else {
		s.activeCompileRefs[clean] = n - 1
	}
	s.activeCompileMu.Unlock()
}

func (s *Store) hydrateIndex() error {
	type diskItem struct {
		digest Digest
		size   int64
		mtime  time.Time
	}
	var items []diskItem
	err := filepath.WalkDir(s.objectsRoot, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		dg, ok := ParseDigest(d.Name())
		if !ok {
			return nil
		}
		info, err := d.Info()
		if err != nil || !info.Mode().IsRegular() {
			return nil
		}
		items = append(items, diskItem{
			digest: dg,
			size:   info.Size(),
			mtime:  info.ModTime(),
		})
		return nil
	})
	if err != nil {
		return err
	}
	// Sort oldest-first so pushing each onto lruHead leaves newest at lruHead and oldest at lruTail.
	sort.Slice(items, func(i, j int) bool {
		return items[i].mtime.Before(items[j].mtime)
	})
	s.idxMu.Lock()
	defer s.idxMu.Unlock()
	for _, it := range items {
		s.upsertEntryLocked(it.digest, it.size, it.mtime, false)
	}
	return nil
}

func (s *Store) pushFrontLocked(e *casEntry) {
	e.prev = nil
	e.next = s.lruHead
	if s.lruHead != nil {
		s.lruHead.prev = e
	} else {
		s.lruTail = e
	}
	s.lruHead = e
}

func (s *Store) unlinkLocked(e *casEntry) {
	if e.prev != nil {
		e.prev.next = e.next
	} else if s.lruHead == e {
		s.lruHead = e.next
	}
	if e.next != nil {
		e.next.prev = e.prev
	} else if s.lruTail == e {
		s.lruTail = e.prev
	}
	e.prev = nil
	e.next = nil
}

func (s *Store) moveToFrontLocked(e *casEntry) {
	if s.lruHead == e {
		return
	}
	s.unlinkLocked(e)
	s.pushFrontLocked(e)
}

func (s *Store) upsertEntryLocked(d Digest, size int64, touchedAt time.Time, touchedInMem bool) {
	if existing, ok := s.index[d]; ok {
		s.totalBytes += size - existing.size
		existing.size = size
		existing.lastTouched = touchedAt
		if touchedInMem {
			existing.touchedInMem = true
		}
		s.moveToFrontLocked(existing)
		return
	}
	e := &casEntry{
		digest:       d,
		size:         size,
		lastTouched:  touchedAt,
		touchedInMem: touchedInMem,
	}
	s.index[d] = e
	s.totalBytes += size
	s.pushFrontLocked(e)
}

func (s *Store) removeEntryLocked(d Digest) (*casEntry, bool) {
	e, ok := s.index[d]
	if !ok {
		return nil, false
	}
	delete(s.index, d)
	s.unlinkLocked(e)
	s.totalBytes -= e.size
	if s.totalBytes < 0 {
		s.totalBytes = 0
	}
	return e, true
}

// RootDir returns the absolute local CAS root directory.
func (s *Store) RootDir() string {
	return s.rootDir
}

// DiskStats returns the tracked CAS object bytes currently on disk and the configured quota ceiling.
func (s *Store) DiskStats() (usedBytes, maxBytes int64) {
	s.idxMu.RLock()
	used := s.totalBytes
	s.idxMu.RUnlock()
	return used, s.maxBytes
}

// ValidHash checks whether h is a lowercase 64-char hex SHA-256 digest.
func ValidHash(h string) bool {
	_, ok := ParseDigest(h)
	return ok
}

// SHA256Hex computes the lowercase hex SHA-256 digest of data.
func SHA256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// ObjectPath resolves objects/sha256/<aa>/<bb>/<hash>, rejecting any invalid hash.
func (s *Store) ObjectPath(hash string) (string, error) {
	d, ok := ParseDigest(hash)
	if !ok {
		return "", fmt.Errorf("invalid sha256 hash: %q", hash)
	}
	p := s.objectPathForDigest(d)
	rel, err := filepath.Rel(s.objectsRoot, p)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", fmt.Errorf("invalid sha256 hash path: %q", hash)
	}
	return p, nil
}

func (s *Store) objectPathForDigest(d Digest) string {
	h := d.Hex()
	return filepath.Join(s.objectsRoot, h[0:2], h[2:4], h)
}

// Has returns true if the object exists in the in-memory CAS index (zero os.Stat syscalls).
func (s *Store) Has(hash string) bool {
	d, ok := ParseDigest(hash)
	if !ok {
		return false
	}
	return s.HasDigest(d)
}

// HasDigest returns true if digest d exists in the in-memory CAS index.
func (s *Store) HasDigest(d Digest) bool {
	s.idxMu.RLock()
	_, ok := s.index[d]
	s.idxMu.RUnlock()
	return ok
}

// Size returns the cached byte size of an object in RAM without calling os.Stat.
func (s *Store) Size(hash string) (int64, bool) {
	d, ok := ParseDigest(hash)
	if !ok {
		return 0, false
	}
	s.idxMu.RLock()
	e, exists := s.index[d]
	var size int64
	if exists {
		size = e.size
	}
	s.idxMu.RUnlock()
	return size, exists
}

// IndexStats returns the number of indexed CAS objects and their total byte size.
func (s *Store) IndexStats() (count int, totalBytes int64) {
	s.idxMu.RLock()
	count = len(s.index)
	totalBytes = s.totalBytes
	s.idxMu.RUnlock()
	return count, totalBytes
}

// Invalidate removes a hash from the in-memory index (self-healing when an external file disappears).
func (s *Store) Invalidate(hash string) {
	d, ok := ParseDigest(hash)
	if !ok {
		return
	}
	s.idxMu.Lock()
	s.removeEntryLocked(d)
	s.idxMu.Unlock()
}

// Missing returns the subset of hashes not currently present in the local CAS (single RLock, zero os.Stat).
func (s *Store) Missing(hashes []string) []string {
	if len(hashes) == 0 {
		return nil
	}
	seen := make(map[Digest]struct{}, len(hashes))
	var out []string
	s.idxMu.RLock()
	for _, h := range hashes {
		d, ok := ParseDigest(h)
		if !ok {
			continue
		}
		if _, dup := seen[d]; dup {
			continue
		}
		seen[d] = struct{}{}
		if _, exists := s.index[d]; !exists {
			out = append(out, h)
		}
	}
	s.idxMu.RUnlock()
	return out
}

// EncodeHaveBitset builds the compact LSB-first ceil(N/8)-byte bitset indicating which hashes
// in orderedHashes already exist locally (matching Arena's cas-packfile.ts encodeHaveBitset).
// Returns (bitset, allPresent) where allPresent is true iff every entry in orderedHashes is cached locally.
func (s *Store) EncodeHaveBitset(orderedHashes []string) ([]byte, bool) {
	if len(orderedHashes) == 0 {
		return nil, true
	}
	bits := make([]byte, (len(orderedHashes)+7)/8)
	allPresent := true
	s.idxMu.RLock()
	for i, h := range orderedHashes {
		d, ok := ParseDigest(h)
		if ok {
			if _, exists := s.index[d]; exists {
				bits[i>>3] |= 1 << (uint(i) & 7)
				continue
			}
		}
		allPresent = false
	}
	s.idxMu.RUnlock()
	return bits, allPresent
}

// Get reads and returns the raw bytes of an object, updating O(1) in-memory LRU recency.
// If the file was removed out-of-band, self-heals the in-memory index before returning the error.
func (s *Store) Get(hash string) ([]byte, error) {
	d, ok := ParseDigest(hash)
	if !ok {
		return nil, fmt.Errorf("invalid sha256 hash: %q", hash)
	}
	p := filepath.Join(s.objectsRoot, hash[0:2], hash[2:4], hash)
	data, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			s.idxMu.Lock()
			s.removeEntryLocked(d)
			s.idxMu.Unlock()
		}
		return nil, err
	}
	now := time.Now()
	s.idxMu.Lock()
	s.upsertEntryLocked(d, int64(len(data)), now, true)
	s.idxMu.Unlock()
	return data, nil
}

// Touch refreshes an existing CAS object's LRU position in O(1) in RAM (zero os.Chtimes disk writes).
func (s *Store) Touch(hash string) {
	d, ok := ParseDigest(hash)
	if !ok {
		return
	}
	now := time.Now()
	s.idxMu.Lock()
	if e, exists := s.index[d]; exists {
		e.lastTouched = now
		e.touchedInMem = true
		s.moveToFrontLocked(e)
	}
	s.idxMu.Unlock()
}

// Put writes bytes atomically into tmp/, verifies SHA-256, chmods 0444, renames into objects/,
// and registers the entry in the in-memory [32]byte index.
func (s *Store) Put(data []byte, expectedHash string) (string, error) {
	if int64(len(data)) > MaxObjectBytes {
		return "", fmt.Errorf("cas object exceeds %d bytes", MaxObjectBytes)
	}
	sum := Digest(sha256.Sum256(data))
	actual := sum.Hex()
	if expectedHash != "" && actual != expectedHash {
		return "", fmt.Errorf("cas hash mismatch: expected %s, got %s", expectedHash, actual)
	}
	if s.HasDigest(sum) {
		now := time.Now()
		s.idxMu.Lock()
		if e, ok := s.index[sum]; ok {
			e.lastTouched = now
			e.touchedInMem = true
			s.moveToFrontLocked(e)
			s.idxMu.Unlock()
			return actual, nil
		}
		s.idxMu.Unlock()
	}

	dest := filepath.Join(s.objectsRoot, actual[0:2], actual[2:4], actual)
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		return "", err
	}

	var rnd [8]byte
	_, _ = rand.Read(rnd[:])
	tmpPath := filepath.Join(s.tmpDir, fmt.Sprintf("%s-%s.tmp", actual[:12], hex.EncodeToString(rnd[:])))
	if err := os.WriteFile(tmpPath, data, 0o600); err != nil {
		return "", err
	}
	_ = os.Chmod(tmpPath, 0o444)

	s.diskMu.Lock()
	if err := os.Rename(tmpPath, dest); err != nil {
		_ = os.Remove(tmpPath)
		if info, statErr := os.Stat(dest); statErr == nil && info.Mode().IsRegular() {
			s.idxMu.Lock()
			s.upsertEntryLocked(sum, info.Size(), time.Now(), true)
			s.idxMu.Unlock()
			s.diskMu.Unlock()
			return actual, nil
		}
		s.diskMu.Unlock()
		return "", err
	}
	s.idxMu.Lock()
	s.upsertEntryLocked(sum, int64(len(data)), time.Now(), true)
	s.idxMu.Unlock()
	s.diskMu.Unlock()
	return actual, nil
}

// putStreamVerified streams exactly `byteLen` bytes from r, verifying SHA-256 against expectedDigest.
// Uses a reusable 32 KiB scratch buffer so unpacking a 64 MiB batch never allocates multi-MiB slices.
func (s *Store) putStreamVerified(r io.Reader, byteLen int64, expectedDigest Digest, copyBuf []byte) error {
	if byteLen > MaxObjectBytes {
		return fmt.Errorf("cas object exceeds %d bytes", MaxObjectBytes)
	}
	hasher := sha256.New()
	limited := io.LimitReader(r, byteLen)

	// Fast path: already indexed locally — still verify the incoming stream's SHA-256 so a corrupt
	// response never passes silently, without touching disk.
	if s.HasDigest(expectedDigest) {
		n, err := io.CopyBuffer(hasher, limited, copyBuf)
		if err != nil {
			return err
		}
		if n != byteLen {
			return errors.New("truncated CAS batch object")
		}
		var actual Digest
		copy(actual[:], hasher.Sum(nil))
		if actual != expectedDigest {
			return fmt.Errorf("cas hash mismatch: expected %s, got %s", expectedDigest.Hex(), actual.Hex())
		}
		now := time.Now()
		s.idxMu.Lock()
		if e, ok := s.index[expectedDigest]; ok {
			e.lastTouched = now
			e.touchedInMem = true
			s.moveToFrontLocked(e)
		}
		s.idxMu.Unlock()
		return nil
	}

	expectedHex := expectedDigest.Hex()
	dest := filepath.Join(s.objectsRoot, expectedHex[0:2], expectedHex[2:4], expectedHex)
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		return err
	}

	var rnd [8]byte
	_, _ = rand.Read(rnd[:])
	tmpPath := filepath.Join(s.tmpDir, fmt.Sprintf("%s-%s.tmp", expectedHex[:12], hex.EncodeToString(rnd[:])))
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	bw := bufio.NewWriterSize(f, 32*1024)
	mw := io.MultiWriter(bw, hasher)
	n, copyErr := io.CopyBuffer(mw, limited, copyBuf)
	flushErr := bw.Flush()
	closeErr := f.Close()
	if copyErr != nil {
		return copyErr
	}
	if flushErr != nil {
		return flushErr
	}
	if closeErr != nil {
		return closeErr
	}
	if n != byteLen {
		return errors.New("truncated CAS batch object")
	}

	var actual Digest
	copy(actual[:], hasher.Sum(nil))
	if actual != expectedDigest {
		return fmt.Errorf("cas hash mismatch: expected %s, got %s", expectedHex, actual.Hex())
	}

	_ = os.Chmod(tmpPath, 0o444)
	s.diskMu.Lock()
	if err := os.Rename(tmpPath, dest); err != nil {
		if info, statErr := os.Stat(dest); statErr == nil && info.Mode().IsRegular() {
			s.idxMu.Lock()
			s.upsertEntryLocked(expectedDigest, info.Size(), time.Now(), true)
			s.idxMu.Unlock()
			s.diskMu.Unlock()
			return nil
		}
		s.diskMu.Unlock()
		return err
	}
	cleanupTmp = false
	s.idxMu.Lock()
	s.upsertEntryLocked(expectedDigest, byteLen, time.Now(), true)
	s.idxMu.Unlock()
	s.diskMu.Unlock()
	return nil
}

// UnpackBatch decodes Arena's binary batch frame format from an in-memory buffer.
func (s *Store) UnpackBatch(body []byte, contentEncoding string) (int, error) {
	return s.UnpackBatchReader(bytes.NewReader(body), contentEncoding)
}

// UnpackBatchReader streams Arena's binary batch frame format directly from an io.Reader:
// repeated [32-byte raw SHA-256][4-byte big-endian uint32 length][raw bytes]
// optionally gzip-compressed, verifying SHA-256 and committing each blob incrementally
// without buffering up to 64 MiB uncompressed in RAM.
func (s *Store) UnpackBatchReader(r io.Reader, contentEncoding string) (int, error) {
	var stream io.Reader
	var gz *gzip.Reader
	switch contentEncoding {
	case "gzip":
		var err error
		gz, err = gzip.NewReader(r)
		if err != nil {
			return 0, fmt.Errorf("gzip reader: %w", err)
		}
		defer gz.Close()
		stream = gz
	case "", "none", "identity":
		stream = r
	default:
		return 0, fmt.Errorf("unsupported CAS batch encoding %q", contentEncoding)
	}

	br := bufio.NewReaderSize(stream, 64*1024)
	copyBuf := make([]byte, 32*1024)
	var hdr [36]byte
	var totalUncompressed int64
	stored := 0

	for {
		n, err := io.ReadFull(br, hdr[:])
		if err == io.EOF {
			break
		}
		if err == io.ErrUnexpectedEOF || (err != nil && n < 36) {
			return stored, errors.New("truncated CAS batch frame header")
		}
		if err != nil {
			return stored, err
		}

		var expectedDigest Digest
		copy(expectedDigest[:], hdr[0:32])
		byteLen := int64(binary.BigEndian.Uint32(hdr[32:36]))
		if byteLen > MaxObjectBytes {
			return stored, errors.New("truncated or oversized CAS batch object")
		}
		totalUncompressed += 36 + byteLen
		if totalUncompressed > MaxBatchBytes {
			return stored, errors.New("uncompressed CAS batch exceeds safety cap")
		}

		if err := s.putStreamVerified(br, byteLen, expectedDigest, copyBuf); err != nil {
			return stored, err
		}
		stored++
	}
	if gz != nil {
		if err := gz.Close(); err != nil {
			return stored, fmt.Errorf("gzip close: %w", err)
		}
	}
	return stored, nil
}

// CompileCacheDir returns the dedicated local directory for a compiled artifact key.
func (s *Store) CompileCacheDir(compileKey string) (string, error) {
	if !ValidHash(compileKey) {
		return "", fmt.Errorf("invalid compile key %q", compileKey)
	}
	dir := filepath.Join(s.compileCacheDir, compileKey[0:2], compileKey)
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

// TmpDir returns the worker's private staging directory.
func (s *Store) TmpDir() string {
	return s.tmpDir
}

// PinCompileCacheDir marks a compile-cache directory (such as a compiled custom checker)
// as pinned so PruneLRU keeps it warm for the entire contest while aggressively pruning
// unpinned student submission binaries.
func PinCompileCacheDir(dir string) error {
	return os.WriteFile(filepath.Join(dir, CompileCachePinnedMarker), []byte("pinned\n"), 0o600)
}

// SetPinnedHashes replaces the set of active-contest CAS hashes protected from LRU eviction.
// Callers pass the union of active contest manifests and testcase blobs from prewarm targets.
func (s *Store) SetPinnedHashes(hashes []string) {
	next := make(map[Digest]struct{}, len(hashes))
	for _, h := range hashes {
		if d, ok := ParseDigest(h); ok {
			next[d] = struct{}{}
		}
	}
	s.idxMu.Lock()
	s.pinned = next
	s.idxMu.Unlock()
}

// PinnedCount returns the number of currently pinned active-contest CAS digests.
func (s *Store) PinnedCount() int {
	s.idxMu.RLock()
	n := len(s.pinned)
	s.idxMu.RUnlock()
	return n
}

// MarkWarmManifest records a problem manifest hash as warm in local CAS for affinity hints.
func (s *Store) MarkWarmManifest(manifestHash string) {
	if !ValidHash(manifestHash) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	filtered := make([]string, 0, len(s.warmManifest)+1)
	filtered = append(filtered, manifestHash)
	for _, h := range s.warmManifest {
		if h != manifestHash && len(filtered) < 64 {
			filtered = append(filtered, h)
		}
	}
	s.warmManifest = filtered
}

// WarmManifests returns up to 64 recently used problem manifest hashes.
func (s *Store) WarmManifests() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]string, len(s.warmManifest))
	copy(out, s.warmManifest)
	return out
}

type cachedFile struct {
	path   string
	size   int64
	mtime  time.Time
	pinned bool
}

// PruneLRU evicts oldest unpinned CAS objects (via the O(1) in-memory LRU list), unpinned student
// compile-cache entries older than StudentCompileTTL (5 min) or above budget (>3 min), idle
// .pxl-pinned custom checkers unused for >PinnedCompileTTL (24h), and orphaned tmp/ staging files
// older than 1 hour. CAS entries touched within the last 10 minutes are never evicted so active
// in-flight jobs (max 180s hard cap) never experience use-after-delete races.
func (s *Store) PruneLRU() (int, error) {
	return s.pruneLRUWithPolicy(10*time.Minute, StudentCompileTTL, OverBudgetCompileMinAge, PinnedCompileTTL)
}

func (s *Store) pruneLRUWithAge(minEvictAge time.Duration) (int, error) {
	return s.pruneLRUWithPolicy(minEvictAge, minEvictAge, minEvictAge, PinnedCompileTTL)
}

func (s *Store) pruneLRUWithPolicy(minEvictAge, studentCompileTTL, overBudgetCompileMinAge, pinnedCompileTTL time.Duration) (int, error) {
	removed := 0
	now := time.Now()
	evictCutoff := now.Add(-minEvictAge)
	studentCompileCutoff := now.Add(-studentCompileTTL)
	overBudgetCutoff := now.Add(-overBudgetCompileMinAge)
	pinnedCompileCutoff := now.Add(-pinnedCompileTTL)

	// 1. Prune orphaned tmp files/dirs older than 1 hour.
	staleCutoff := now.Add(-1 * time.Hour)
	if entries, err := os.ReadDir(s.tmpDir); err == nil {
		for _, ent := range entries {
			info, err := ent.Info()
			if err != nil {
				continue
			}
			if info.ModTime().Before(staleCutoff) {
				if err := removeTreeWritable(filepath.Join(s.tmpDir, ent.Name())); err == nil {
					removed++
				}
			}
		}
	}

	// 2. Prune unpinned CAS objects above maxBytes from the in-memory LRU tail in O(evicted) with zero WalkDir/stat scans.
	var candidates []Digest
	s.idxMu.RLock()
	overBudget := s.totalBytes > s.maxBytes
	target := int64(float64(s.maxBytes) * 0.85)
	if overBudget {
		projected := s.totalBytes
		for cur := s.lruTail; cur != nil && projected > target; cur = cur.prev {
			if cur.lastTouched.After(evictCutoff) {
				// List is ordered MRU -> LRU; everything closer to head is even newer.
				break
			}
			if _, isPinned := s.pinned[cur.digest]; isPinned {
				// Active-contest blobs stay pinned for the duration of the contest; keep scanning for unpinned entries.
				continue
			}
			candidates = append(candidates, cur.digest)
			projected -= cur.size
		}
	}
	s.idxMu.RUnlock()

	for _, dg := range candidates {
		s.idxMu.RLock()
		stillOver := s.totalBytes > target
		s.idxMu.RUnlock()
		if !stillOver {
			break
		}

		objPath := s.objectPathForDigest(dg)
		// Serialize disk unlink against concurrent Put/putStreamVerified rename using diskMu.
		s.diskMu.Lock()
		s.idxMu.Lock()
		live, exists := s.index[dg]
		_, isPinned := s.pinned[dg]
		if !exists || isPinned || live.lastTouched.After(evictCutoff) {
			s.idxMu.Unlock()
			s.diskMu.Unlock()
			continue
		}
		_ = os.Chmod(objPath, 0o600)
		rmErr := os.Remove(objPath)
		if rmErr == nil || errors.Is(rmErr, os.ErrNotExist) {
			s.removeEntryLocked(dg)
			removed++
		}
		s.idxMu.Unlock()
		s.diskMu.Unlock()
	}

	// 3. Prune compile-cache directories:
	//    - Unpinned student submission binaries expire after studentCompileTTL (5 min) even below budget (~90% disk savings).
	//    - Pinned entries (.pxl-pinned custom checkers) stay warm for the full contest and expire only after pinnedCompileTTL (24h idle).
	//    - If remaining entries still exceed 25% of maxBytes, evict oldest unpinned entries older than overBudgetCompileMinAge (3m).
	compileBudget := s.maxBytes / 4
	if s.maxBytes >= 256*1024*1024 && compileBudget < 64*1024*1024 {
		compileBudget = 64 * 1024 * 1024
	}
	if compileBudget < 1024 {
		compileBudget = 1024
	}
	var cacheDirs []cachedFile
	var compileTotal int64
	if buckets, err := os.ReadDir(s.compileCacheDir); err == nil {
		for _, b := range buckets {
			if !b.IsDir() {
				continue
			}
			bucketPath := filepath.Join(s.compileCacheDir, b.Name())
			kids, err := os.ReadDir(bucketPath)
			if err != nil {
				continue
			}
			for _, k := range kids {
				if !k.IsDir() {
					continue
				}
				dirPath := filepath.Join(bucketPath, k.Name())
				var dirSize int64
				var latest time.Time
				isPinned := false
				if info, iErr := k.Info(); iErr == nil {
					latest = info.ModTime()
				}
				if pinInfo, pErr := os.Lstat(filepath.Join(dirPath, CompileCachePinnedMarker)); pErr == nil && pinInfo.Mode().IsRegular() {
					isPinned = true
				}
				_ = filepath.WalkDir(dirPath, func(_ string, d os.DirEntry, wErr error) error {
					if wErr != nil || d.IsDir() {
						return nil
					}
					if info, iErr := d.Info(); iErr == nil {
						dirSize += info.Size()
						if info.ModTime().After(latest) {
							latest = info.ModTime()
						}
					}
					return nil
				})
				compileTotal += dirSize
				cacheDirs = append(cacheDirs, cachedFile{path: dirPath, size: dirSize, mtime: latest, pinned: isPinned})
			}
		}
	}

	evictCompileDir := func(d cachedFile, cutoff time.Time, allowPinned bool) bool {
		if d.pinned && !allowPinned {
			return false
		}
		if d.mtime.After(cutoff) {
			return false
		}
		// Re-stat right before rename so a concurrent readCachedArtifact / readCachedChecker hit is never evicted.
		if freshDir, sErr := os.Stat(d.path); sErr != nil || freshDir.ModTime().After(cutoff) {
			return false
		}
		// Hold activeCompileMu across the active-ref check and fast atomic rename so a concurrent
		// AcquireCompileDir in Engine.Run / RunCustomChecker can never race with eviction.
		clean := filepath.Clean(d.path)
		var rnd [6]byte
		_, _ = rand.Read(rnd[:])
		evictPath := filepath.Join(s.tmpDir, fmt.Sprintf("evict-%s", hex.EncodeToString(rnd[:])))
		s.activeCompileMu.Lock()
		if s.activeCompileRefs[clean] > 0 {
			s.activeCompileMu.Unlock()
			return false
		}
		renameErr := os.Rename(d.path, evictPath)
		s.activeCompileMu.Unlock()
		if renameErr == nil {
			_ = removeTreeWritable(evictPath)
			compileTotal -= d.size
			removed++
			return true
		}
		return false
	}

	remaining := cacheDirs[:0]
	for _, d := range cacheDirs {
		if d.pinned {
			if !d.mtime.After(pinnedCompileCutoff) && evictCompileDir(d, pinnedCompileCutoff, true) {
				continue
			}
		} else if !d.mtime.After(studentCompileCutoff) {
			if evictCompileDir(d, studentCompileCutoff, false) {
				continue
			}
		}
		remaining = append(remaining, d)
	}

	if compileTotal > compileBudget {
		sort.Slice(remaining, func(i, j int) bool {
			return remaining[i].mtime.Before(remaining[j].mtime)
		})
		targetCompile := int64(float64(compileBudget) * 0.80)
		for _, d := range remaining {
			if compileTotal <= targetCompile {
				break
			}
			evictCompileDir(d, overBudgetCutoff, false)
		}
	}

	return removed, nil
}

func removeTreeWritable(root string) error {
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err == nil && d.Type()&os.ModeSymlink == 0 {
			if d.IsDir() {
				_ = os.Chmod(p, 0o700)
			} else {
				_ = os.Chmod(p, 0o600)
			}
		}
		return nil
	})
	return os.RemoveAll(root)
}

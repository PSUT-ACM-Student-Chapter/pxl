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
	"sync"
	"time"
)

const (
	MaxBatchBytes   = 64 * 1024 * 1024 // 64 MiB uncompressed safety ceiling per batch
	MaxObjectBytes  = 32 * 1024 * 1024 // 32 MiB max single testcase/blob
	DefaultMaxBytes = 4 * 1024 * 1024 * 1024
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

	idxMu      sync.RWMutex
	index      map[Digest]*casEntry
	lruHead    *casEntry // most recently used
	lruTail    *casEntry // least recently used
	totalBytes int64

	mu           sync.RWMutex
	warmManifest []string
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
		rootDir:         abs,
		objectsRoot:     filepath.Join(abs, "objects", "sha256"),
		tmpDir:          filepath.Join(abs, "tmp"),
		compileCacheDir: filepath.Join(abs, "compile-cache"),
		maxBytes:        maxBytes,
		index:           make(map[Digest]*casEntry, 256),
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
	if !ValidHash(hash) {
		return "", fmt.Errorf("invalid sha256 hash: %q", hash)
	}
	return filepath.Join(s.objectsRoot, hash[0:2], hash[2:4], hash), nil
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
			s.moveToFrontLocked(e)
			s.idxMu.Unlock()
			return actual, nil
		}
		s.idxMu.Unlock()
	}

	dest := filepath.Join(s.objectsRoot, actual[0:2], actual[2:4], actual)
	if info, err := os.Stat(dest); err == nil && info.Mode().IsRegular() {
		s.idxMu.Lock()
		s.upsertEntryLocked(sum, info.Size(), time.Now(), false)
		s.idxMu.Unlock()
		return actual, nil
	}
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
	if err := os.Rename(tmpPath, dest); err != nil {
		_ = os.Remove(tmpPath)
		if info, statErr := os.Stat(dest); statErr == nil && info.Mode().IsRegular() {
			s.idxMu.Lock()
			s.upsertEntryLocked(sum, info.Size(), time.Now(), false)
			s.idxMu.Unlock()
			return actual, nil
		}
		return "", err
	}
	s.idxMu.Lock()
	s.upsertEntryLocked(sum, int64(len(data)), time.Now(), false)
	s.idxMu.Unlock()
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
	if err := os.Rename(tmpPath, dest); err != nil {
		if info, statErr := os.Stat(dest); statErr == nil && info.Mode().IsRegular() {
			s.idxMu.Lock()
			s.upsertEntryLocked(expectedDigest, info.Size(), time.Now(), false)
			s.idxMu.Unlock()
			return nil
		}
		return err
	}
	cleanupTmp = false
	s.idxMu.Lock()
	s.upsertEntryLocked(expectedDigest, byteLen, time.Now(), false)
	s.idxMu.Unlock()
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
	path  string
	size  int64
	mtime time.Time
}

// PruneLRU evicts oldest CAS objects (via the O(1) in-memory LRU list), oldest compile-cache entries,
// and orphaned tmp/ staging files older than 1 hour. Entries touched within the last 10 minutes are
// never evicted so active in-flight jobs (max 180s hard cap) never experience use-after-delete races.
func (s *Store) PruneLRU() (int, error) {
	return s.pruneLRUWithAge(10 * time.Minute)
}

func (s *Store) pruneLRUWithAge(minEvictAge time.Duration) (int, error) {
	removed := 0
	now := time.Now()
	evictCutoff := now.Add(-minEvictAge)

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

	// 2. Prune CAS objects above maxBytes using the in-memory LRU tail (zero WalkDir syscalls).
	type evictCandidate struct {
		digest       Digest
		size         int64
		lastTouched  time.Time
		touchedInMem bool
	}
	var candidates []evictCandidate
	s.idxMu.RLock()
	overBudget := s.totalBytes > s.maxBytes
	target := int64(float64(s.maxBytes) * 0.85)
	if overBudget {
		projected := s.totalBytes
		for cur := s.lruTail; cur != nil && projected > target; cur = cur.prev {
			candidates = append(candidates, evictCandidate{
				digest:       cur.digest,
				size:         cur.size,
				lastTouched:  cur.lastTouched,
				touchedInMem: cur.touchedInMem,
			})
			// Only count toward projected savings if already eligible in RAM; untouched entries
			// may still be inspected for external backdating below.
			if !cur.lastTouched.After(evictCutoff) {
				projected -= cur.size
			}
		}
	}
	s.idxMu.RUnlock()

	for _, c := range candidates {
		s.idxMu.RLock()
		stillOver := s.totalBytes > target
		s.idxMu.RUnlock()
		if !stillOver {
			break
		}

		objPath := s.objectPathForDigest(c.digest)
		if c.lastTouched.After(evictCutoff) {
			// Active in-memory touches are always protected.
			if c.touchedInMem {
				continue
			}
			// Untouched entries may have been externally backdated on disk (e.g. tests or restarts).
			if info, err := os.Stat(objPath); err != nil || info.ModTime().After(evictCutoff) {
				continue
			}
		}

		// Re-check under write lock right before unlinking so a concurrent Touch/Get never races.
		s.idxMu.Lock()
		live, exists := s.index[c.digest]
		if !exists || (live.touchedInMem && live.lastTouched.After(evictCutoff)) {
			s.idxMu.Unlock()
			continue
		}
		s.removeEntryLocked(c.digest)
		s.idxMu.Unlock()

		_ = os.Chmod(objPath, 0o600)
		if err := os.Remove(objPath); err == nil || errors.Is(err, os.ErrNotExist) {
			removed++
		} else {
			// Restore index entry if unlink failed unexpectedly so index stays consistent with disk.
			if info, sErr := os.Stat(objPath); sErr == nil && info.Mode().IsRegular() {
				s.idxMu.Lock()
				s.upsertEntryLocked(c.digest, info.Size(), c.lastTouched, c.touchedInMem)
				s.idxMu.Unlock()
			}
		}
	}

	// 3. Prune compile-cache directories above 25% of maxBytes (capped cleanly for small quotas).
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
				if info, iErr := k.Info(); iErr == nil {
					latest = info.ModTime()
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
				cacheDirs = append(cacheDirs, cachedFile{path: dirPath, size: dirSize, mtime: latest})
			}
		}
	}
	if compileTotal > compileBudget {
		sort.Slice(cacheDirs, func(i, j int) bool {
			return cacheDirs[i].mtime.Before(cacheDirs[j].mtime)
		})
		targetCompile := int64(float64(compileBudget) * 0.80)
		for _, d := range cacheDirs {
			if compileTotal <= targetCompile {
				break
			}
			if d.mtime.After(evictCutoff) {
				continue
			}
			// Re-stat right before rename so a concurrent readCachedArtifact hit is never evicted.
			if freshDir, sErr := os.Stat(d.path); sErr != nil || freshDir.ModTime().After(evictCutoff) {
				continue
			}
			// Atomic rename into tmp/ before RemoveAll so concurrent readers never see half-deleted artifacts.
			var rnd [6]byte
			_, _ = rand.Read(rnd[:])
			evictPath := filepath.Join(s.tmpDir, fmt.Sprintf("evict-%s", hex.EncodeToString(rnd[:])))
			if err := os.Rename(d.path, evictPath); err == nil {
				_ = removeTreeWritable(evictPath)
				compileTotal -= d.size
				removed++
			}
		}
	}

	return removed, nil
}

func removeTreeWritable(root string) error {
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err == nil {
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

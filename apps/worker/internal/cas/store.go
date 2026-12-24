package cas

import (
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
	"regexp"
	"sort"
	"sync"
	"time"
)

const (
	MaxBatchBytes   = 64 * 1024 * 1024 // 64 MiB uncompressed safety ceiling per batch
	MaxObjectBytes  = 32 * 1024 * 1024 // 32 MiB max single testcase/blob
	DefaultMaxBytes = 4 * 1024 * 1024 * 1024
)

var sha256HexRe = regexp.MustCompile(`^[a-f0-9]{64}$`)

// Store manages an immutable, self-verifying Git-style local Content-Addressable Store
// plus a derived local compile cache on plain OS filesystems (no FUSE/NFS).
type Store struct {
	rootDir         string
	objectsRoot     string
	tmpDir          string
	compileCacheDir string
	maxBytes        int64

	mu           sync.RWMutex
	warmManifest []string
}

// Open initializes a local CAS directory with 0700 permissions to isolate secret testcases
// from other local OS accounts.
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
	}
	for _, d := range []string{s.rootDir, s.objectsRoot, s.tmpDir, s.compileCacheDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, fmt.Errorf("create cas dir %s: %w", d, err)
		}
	}
	return s, nil
}

// RootDir returns the absolute local CAS root directory.
func (s *Store) RootDir() string {
	return s.rootDir
}

// ValidHash checks whether h is a lowercase 64-char hex SHA-256 digest.
func ValidHash(h string) bool {
	return sha256HexRe.MatchString(h)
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

// Has returns true if the object exists locally.
func (s *Store) Has(hash string) bool {
	p, err := s.ObjectPath(hash)
	if err != nil {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// Missing returns the subset of hashes not currently present in the local CAS.
func (s *Store) Missing(hashes []string) []string {
	seen := make(map[string]struct{}, len(hashes))
	var out []string
	for _, h := range hashes {
		if !ValidHash(h) {
			continue
		}
		if _, dup := seen[h]; dup {
			continue
		}
		seen[h] = struct{}{}
		if !s.Has(h) {
			out = append(out, h)
		}
	}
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
	for i, h := range orderedHashes {
		if s.Has(h) {
			bits[i>>3] |= 1 << (uint(i) & 7)
		} else {
			allPresent = false
		}
	}
	return bits, allPresent
}

// Get reads and returns the raw bytes of an object, touching mtime for LRU tracking.
func (s *Store) Get(hash string) ([]byte, error) {
	p, err := s.ObjectPath(hash)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	_ = os.Chtimes(p, now, now)
	return data, nil
}

// Touch refreshes an existing CAS object's mtime for LRU tracking without reading its bytes
// (used for stdin `.in` blobs passed by file path directly to the sandbox).
func (s *Store) Touch(hash string) {
	p, err := s.ObjectPath(hash)
	if err != nil {
		return
	}
	now := time.Now()
	_ = os.Chtimes(p, now, now)
}

// Put writes bytes atomically into tmp/, verifies SHA-256, chmods 0444, and renames into objects/.
func (s *Store) Put(data []byte, expectedHash string) (string, error) {
	if int64(len(data)) > MaxObjectBytes {
		return "", fmt.Errorf("cas object exceeds %d bytes", MaxObjectBytes)
	}
	actual := SHA256Hex(data)
	if expectedHash != "" && actual != expectedHash {
		return "", fmt.Errorf("cas hash mismatch: expected %s, got %s", expectedHash, actual)
	}
	dest, err := s.ObjectPath(actual)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(dest); err == nil {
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
		if _, statErr := os.Stat(dest); statErr == nil {
			return actual, nil
		}
		return "", err
	}
	return actual, nil
}

// UnpackBatch decodes Arena's binary batch frame format:
// repeated [32-byte raw SHA-256][4-byte big-endian uint32 length][raw bytes]
// optionally gzip-compressed (matching apps/arena/src/lib/cas.ts).
func (s *Store) UnpackBatch(body []byte, contentEncoding string) (int, error) {
	var raw []byte
	switch contentEncoding {
	case "gzip":
		zr, err := gzip.NewReader(bytes.NewReader(body))
		if err != nil {
			return 0, fmt.Errorf("gzip reader: %w", err)
		}
		defer zr.Close()
		limited := io.LimitReader(zr, MaxBatchBytes+1)
		buf, err := io.ReadAll(limited)
		if err != nil {
			return 0, fmt.Errorf("gzip read: %w", err)
		}
		if len(buf) > MaxBatchBytes {
			return 0, errors.New("uncompressed CAS batch exceeds safety cap")
		}
		raw = buf
	case "", "none", "identity":
		if len(body) > MaxBatchBytes {
			return 0, errors.New("CAS batch exceeds safety cap")
		}
		raw = body
	default:
		return 0, fmt.Errorf("unsupported CAS batch encoding %q", contentEncoding)
	}

	offset := 0
	stored := 0
	for offset < len(raw) {
		if offset+36 > len(raw) {
			return stored, errors.New("truncated CAS batch frame header")
		}
		expectedHash := hex.EncodeToString(raw[offset : offset+32])
		byteLen := uint64(binary.BigEndian.Uint32(raw[offset+32 : offset+36]))
		offset += 36
		if byteLen > MaxObjectBytes || uint64(len(raw)-offset) < byteLen {
			return stored, errors.New("truncated or oversized CAS batch object")
		}
		payload := raw[offset : offset+int(byteLen)]
		offset += int(byteLen)
		if _, err := s.Put(payload, expectedHash); err != nil {
			return stored, err
		}
		stored++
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

// PruneLRU evicts oldest CAS objects, oldest compile-cache entries, and orphaned tmp/ staging
// files older than 1 hour. Entries touched within the last 10 minutes are never evicted so
// active in-flight jobs (max 180s hard cap) never experience use-after-delete races.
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

	// 2. Prune objects/sha256 above maxBytes (never evicting recently used blobs).
	var files []cachedFile
	var total int64

	err := filepath.WalkDir(s.objectsRoot, func(path string, d os.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		total += info.Size()
		files = append(files, cachedFile{path: path, size: info.Size(), mtime: info.ModTime()})
		return nil
	})
	if err != nil {
		return removed, err
	}
	if total > s.maxBytes {
		sort.Slice(files, func(i, j int) bool {
			return files[i].mtime.Before(files[j].mtime)
		})
		target := int64(float64(s.maxBytes) * 0.85)
		for _, f := range files {
			if total <= target {
				break
			}
			if f.mtime.After(evictCutoff) {
				continue
			}
			// Re-stat right before unlink to prevent evicting an object touched during WalkDir.
			if freshInfo, sErr := os.Stat(f.path); sErr != nil || freshInfo.ModTime().After(evictCutoff) {
				continue
			}
			_ = os.Chmod(f.path, 0o600)
			if err := os.Remove(f.path); err == nil {
				total -= f.size
				removed++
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
		target := int64(float64(compileBudget) * 0.80)
		for _, d := range cacheDirs {
			if compileTotal <= target {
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

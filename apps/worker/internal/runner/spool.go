package runner

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
)

const (
	maxSpoolEntries = 512
	spoolEntryTTL   = 2 * time.Hour
	maxSpoolFileLen = 2 * 1024 * 1024 // 2 MiB safety cap per spooled verdict
)

var safeJobIDRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

// JitterDuration applies symmetric ±fraction randomized jitter using crypto/rand
// so fleets of workers never reconnect in lockstep waves ("thundering recovery").
func JitterDuration(base time.Duration, fraction float64) time.Duration {
	if base <= 0 || fraction <= 0 {
		return base
	}
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return base
	}
	u := (float64(binary.BigEndian.Uint64(b[:]))/float64(^uint64(0)))*2.0 - 1.0
	scaled := float64(base) * (1.0 + u*fraction)
	minWait := 50 * time.Millisecond
	if base < minWait {
		minWait = base / 2
	}
	if scaled < float64(minWait) {
		return minWait
	}
	return time.Duration(scaled)
}

type spooledResult struct {
	SavedAtUnix int64                `json:"savedAtUnix"`
	Request     client.ResultRequest `json:"request"`
}

// ResultSpool persists completed judge results atomically on local disk until Arena
// acknowledges them (200 OK) or fences them as stale (409 Conflict), preventing lost
// work during brief Arena restarts or Wi-Fi blips (#590).
type ResultSpool struct {
	dir      string
	ttl      time.Duration
	mu       sync.Mutex
	inFlight map[string]struct{}
}

// OpenResultSpool opens (and creates with 0700 permissions) the local pending-results directory.
func OpenResultSpool(dir string) (*ResultSpool, error) {
	if strings.TrimSpace(dir) == "" {
		return nil, nil
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(abs, 0o700); err != nil {
		return nil, fmt.Errorf("create spool dir %s: %w", abs, err)
	}
	return &ResultSpool{
		dir:      abs,
		ttl:      spoolEntryTTL,
		inFlight: make(map[string]struct{}),
	}, nil
}

func spoolFilename(jobID string, epoch int) string {
	clean := safeJobIDRe.ReplaceAllString(strings.TrimSpace(jobID), "_")
	clean = strings.Trim(clean, "._-")
	if clean == "" {
		clean = "job"
	}
	if len(clean) > 64 {
		clean = clean[:64]
	}
	return fmt.Sprintf("%s-e%d.json", clean, epoch)
}

func (s *ResultSpool) entryPath(jobID string, epoch int) string {
	return filepath.Join(s.dir, spoolFilename(jobID, epoch))
}

// MarkInFlight marks a job/epoch as actively being uploaded by Execute() so background FlushSpool skips it.
func (s *ResultSpool) MarkInFlight(jobID string, epoch int) {
	if s == nil {
		return
	}
	s.mu.Lock()
	if s.inFlight == nil {
		s.inFlight = make(map[string]struct{})
	}
	s.inFlight[spoolFilename(jobID, epoch)] = struct{}{}
	s.mu.Unlock()
}

// UnmarkInFlight releases an active Execute() upload marker.
func (s *ResultSpool) UnmarkInFlight(jobID string, epoch int) {
	if s == nil {
		return
	}
	s.mu.Lock()
	delete(s.inFlight, spoolFilename(jobID, epoch))
	s.mu.Unlock()
}

// Save atomically writes a completed ResultRequest to disk (chmod 0600, temp + rename).
func (s *ResultSpool) Save(req client.ResultRequest) error {
	if s == nil {
		return nil
	}
	payload, err := json.Marshal(spooledResult{
		SavedAtUnix: time.Now().Unix(),
		Request:     req,
	})
	if err != nil {
		return err
	}
	if len(payload) > maxSpoolFileLen {
		return fmt.Errorf("spooled result exceeds %d bytes", maxSpoolFileLen)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	s.pruneLocked()
	var rnd [6]byte
	_, _ = rand.Read(rnd[:])
	tmpPath := filepath.Join(s.dir, fmt.Sprintf(".tmp-%s.json", hex.EncodeToString(rnd[:])))
	if err := os.WriteFile(tmpPath, payload, 0o600); err != nil {
		return err
	}
	dest := s.entryPath(req.JobID, req.AttemptEpoch)
	if err := os.Rename(tmpPath, dest); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// Delete removes a spooled verdict once Arena confirms or fences it.
func (s *ResultSpool) Delete(jobID string, epoch int) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = os.Remove(s.entryPath(jobID, epoch))
}

// ListPending loads all non-expired, non-in-flight spooled results sorted oldest-first and prunes expired/corrupt files.
func (s *ResultSpool) ListPending() []client.ResultRequest {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return nil
	}
	now := time.Now()
	type item struct {
		savedAt int64
		req     client.ResultRequest
	}
	var pending []item
	for _, ent := range entries {
		if ent.IsDir() || strings.HasPrefix(ent.Name(), ".tmp-") || !strings.HasSuffix(ent.Name(), ".json") {
			continue
		}
		if _, active := s.inFlight[ent.Name()]; active {
			continue
		}
		full := filepath.Join(s.dir, ent.Name())
		info, err := ent.Info()
		if err != nil || info.Size() > maxSpoolFileLen {
			_ = os.Remove(full)
			continue
		}
		raw, err := os.ReadFile(full)
		if err != nil {
			continue
		}
		var rec spooledResult
		if err := json.Unmarshal(raw, &rec); err != nil || rec.Request.JobID == "" {
			_ = os.Remove(full)
			continue
		}
		if rec.SavedAtUnix > 0 && now.Sub(time.Unix(rec.SavedAtUnix, 0)) > s.ttl {
			_ = os.Remove(full)
			continue
		}
		pending = append(pending, item{savedAt: rec.SavedAtUnix, req: rec.Request})
	}
	sort.Slice(pending, func(i, j int) bool {
		return pending[i].savedAt < pending[j].savedAt
	})
	out := make([]client.ResultRequest, len(pending))
	for i, it := range pending {
		out[i] = it.req
	}
	return out
}

func (s *ResultSpool) pruneLocked() {
	entries, err := os.ReadDir(s.dir)
	if err != nil || len(entries) < maxSpoolEntries {
		return
	}
	type fileMeta struct {
		path    string
		modTime time.Time
	}
	var files []fileMeta
	now := time.Now()
	for _, ent := range entries {
		if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".json") {
			continue
		}
		full := filepath.Join(s.dir, ent.Name())
		info, err := ent.Info()
		if err != nil {
			continue
		}
		if now.Sub(info.ModTime()) > s.ttl {
			_ = os.Remove(full)
			continue
		}
		files = append(files, fileMeta{path: full, modTime: info.ModTime()})
	}
	if len(files) < maxSpoolEntries {
		return
	}
	sort.Slice(files, func(i, j int) bool {
		return files[i].modTime.Before(files[j].modTime)
	})
	excess := len(files) - maxSpoolEntries + 1
	for i := 0; i < excess && i < len(files); i++ {
		_ = os.Remove(files[i].path)
	}
}

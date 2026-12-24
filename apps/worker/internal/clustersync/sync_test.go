package clustersync

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const testContestID = "11111111-1111-4111-8111-111111111111"

// fakeArenaNode simulates an Arena node exposing /api/cluster/* and /api/cas/* for deterministic tests.
type fakeArenaNode struct {
	nodeID       string
	token        string
	mu           sync.Mutex
	snapshotHash string
	revisions    []map[string]any
	events       map[string]clusterEvent // keyed by eventId
	casBlobs     map[string][]byte
	down         atomic.Bool
	eventPulls   atomic.Int64
	merkleHits   atomic.Int64
	casPuts      atomic.Int64
}

func newFakeArenaNode(nodeID, token string) *fakeArenaNode {
	return &fakeArenaNode{
		nodeID:   nodeID,
		token:    token,
		events:   make(map[string]clusterEvent),
		casBlobs: make(map[string][]byte),
	}
}

func (n *fakeArenaNode) putBlob(data []byte) string {
	sum := sha256.Sum256(data)
	h := hex.EncodeToString(sum[:])
	n.mu.Lock()
	n.casBlobs[h] = append([]byte(nil), data...)
	n.mu.Unlock()
	return h
}

func (n *fakeArenaNode) addEvent(ev clusterEvent) {
	n.mu.Lock()
	n.events[ev.EventID] = ev
	n.mu.Unlock()
}

func (n *fakeArenaNode) eventCount() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return len(n.events)
}

func (n *fakeArenaNode) hasBlob(h string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	_, ok := n.casBlobs[h]
	return ok
}

func (n *fakeArenaNode) handler() http.Handler {
	mux := http.NewServeMux()
	auth := func(w http.ResponseWriter, r *http.Request) bool {
		if n.down.Load() {
			http.Error(w, "simulated network partition", http.StatusBadGateway)
			return false
		}
		if r.Header.Get("Authorization") != "Bearer "+n.token {
			http.Error(w, `{"ok":false,"error":"unauthorized"}`, http.StatusUnauthorized)
			return false
		}
		return true
	}

	mux.HandleFunc("/api/cluster/watermarks", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		n.mu.Lock()
		wm := make(map[string]int64)
		for _, ev := range n.events {
			if ev.OriginSeq > wm[ev.OriginNodeID] {
				wm[ev.OriginNodeID] = ev.OriginSeq
			}
		}
		snapHash := n.snapshotHash
		n.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":                  true,
			"localNodeId":         n.nodeID,
			"contestSnapshotHash": snapHash,
			"watermarks":          wm,
		})
	})

	mux.HandleFunc("/api/cluster/snapshot", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		n.mu.Lock()
		revs := n.revisions
		n.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok": true,
			"snapshot": map[string]any{
				"activeRevisions": revs,
			},
		})
	})

	mux.HandleFunc("/api/cluster/events", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		switch r.Method {
		case http.MethodGet:
			n.eventPulls.Add(1)
			limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
			if limit <= 0 {
				limit = 200
			}
			originFilter := r.URL.Query().Get("originNodeId")
			bucketParam := r.URL.Query().Get("bucketIndex")
			var wm map[string]int64
			if raw := r.URL.Query().Get("watermarks"); raw != "" {
				_ = json.Unmarshal([]byte(raw), &wm)
			}

			n.mu.Lock()
			var matched []clusterEvent
			for _, ev := range n.events {
				if originFilter != "" && bucketParam != "" {
					bIdx, _ := strconv.Atoi(bucketParam)
					minSeq := int64(bIdx * 100)
					maxSeq := minSeq + 99
					if ev.OriginNodeID == originFilter && ev.OriginSeq >= minSeq && ev.OriginSeq <= maxSeq {
						matched = append(matched, ev)
					}
					continue
				}
				if ev.OriginSeq > wm[ev.OriginNodeID] {
					matched = append(matched, ev)
				}
			}
			n.mu.Unlock()

			sort.Slice(matched, func(i, j int) bool {
				if matched[i].HlcTs != matched[j].HlcTs {
					return matched[i].HlcTs < matched[j].HlcTs
				}
				return matched[i].EventID < matched[j].EventID
			})
			if len(matched) > limit {
				matched = matched[:limit]
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":     true,
				"count":  len(matched),
				"events": matched,
			})

		case http.MethodPost:
			var body struct {
				ContestID string         `json:"contestId"`
				Events    []clusterEvent `json:"events"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				http.Error(w, "bad json", http.StatusBadRequest)
				return
			}
			inserted := 0
			n.mu.Lock()
			for _, ev := range body.Events {
				if _, exists := n.events[ev.EventID]; !exists {
					n.events[ev.EventID] = ev
					inserted++
				}
			}
			n.mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":           true,
				"received":     len(body.Events),
				"inserted":     inserted,
				"materialized": inserted,
			})
		}
	})

	mux.HandleFunc("/api/cluster/merkle", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		n.merkleHits.Add(1)
		n.mu.Lock()
		summary := buildTestMerkle(n.events)
		n.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":          true,
			"localNodeId": n.nodeID,
			"truncated":   false,
			"merkle":      summary,
		})
	})

	mux.HandleFunc("/api/cas/missing", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		var req struct {
			Hashes []string `json:"hashes"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		n.mu.Lock()
		var missing []string
		for _, h := range req.Hashes {
			if _, ok := n.casBlobs[h]; !ok {
				missing = append(missing, h)
			}
		}
		n.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "missing": missing})
	})

	mux.HandleFunc("/api/cas/fetch-batch", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		var req struct {
			Hashes []string `json:"hashes"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		var framed bytes.Buffer
		n.mu.Lock()
		for _, h := range req.Hashes {
			blob, ok := n.casBlobs[h]
			if !ok {
				continue
			}
			rawH, _ := hex.DecodeString(h)
			framed.Write(rawH)
			var lenBuf [4]byte
			binary.BigEndian.PutUint32(lenBuf[:], uint32(len(blob)))
			framed.Write(lenBuf[:])
			framed.Write(blob)
		}
		n.mu.Unlock()

		var gz bytes.Buffer
		zw := gzip.NewWriter(&gz)
		_, _ = zw.Write(framed.Bytes())
		_ = zw.Close()

		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Pxl-Cas-Compression", "gzip")
		_, _ = w.Write(gz.Bytes())
	})

	mux.HandleFunc("/api/cas/put-batch", func(w http.ResponseWriter, r *http.Request) {
		if !auth(w, r) {
			return
		}
		n.casPuts.Add(1)
		raw, _ := io.ReadAll(r.Body)
		comp := r.Header.Get("X-Pxl-Cas-Compression")
		blobs, err := decodeCasBatchFrames(raw, comp)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		stored := 0
		existed := 0
		n.mu.Lock()
		for h, b := range blobs {
			if _, ok := n.casBlobs[h]; ok {
				existed++
			} else {
				n.casBlobs[h] = b
				stored++
			}
		}
		n.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":      true,
			"stored":  stored,
			"existed": existed,
			"count":   len(blobs),
		})
	})

	return mux
}

func buildTestMerkle(events map[string]clusterEvent) merkleSummary {
	type key struct {
		origin string
		idx    int
	}
	grouped := make(map[key][]clusterEvent)
	for _, ev := range events {
		k := key{ev.OriginNodeID, int(ev.OriginSeq / 100)}
		grouped[k] = append(grouped[k], ev)
	}
	var buckets []merkleBucket
	for k, list := range grouped {
		sort.Slice(list, func(i, j int) bool {
			if list[i].OriginSeq != list[j].OriginSeq {
				return list[i].OriginSeq < list[j].OriginSeq
			}
			return list[i].EventID < list[j].EventID
		})
		lines := make([]string, len(list))
		for i, e := range list {
			lines[i] = fmt.Sprintf("%d|%s|%s", e.OriginSeq, e.EventID, e.HlcTs)
		}
		sum := sha256.Sum256([]byte(strings.Join(lines, "\n")))
		buckets = append(buckets, merkleBucket{
			OriginNodeID: k.origin,
			BucketIndex:  k.idx,
			MinSeq:       list[0].OriginSeq,
			MaxSeq:       list[len(list)-1].OriginSeq,
			Count:        len(list),
			Hash:         hex.EncodeToString(sum[:]),
		})
	}
	sort.Slice(buckets, func(i, j int) bool {
		if buckets[i].OriginNodeID != buckets[j].OriginNodeID {
			return buckets[i].OriginNodeID < buckets[j].OriginNodeID
		}
		return buckets[i].BucketIndex < buckets[j].BucketIndex
	})
	rootLines := make([]string, len(buckets))
	for i, b := range buckets {
		rootLines[i] = fmt.Sprintf("%s:%d:%d:%s", b.OriginNodeID, b.BucketIndex, b.Count, b.Hash)
	}
	rootSum := sha256.Sum256([]byte(strings.Join(rootLines, "\n")))
	return merkleSummary{
		BucketSize:  100,
		RootHash:    hex.EncodeToString(rootSum[:]),
		TotalEvents: len(events),
		Buckets:     buckets,
	}
}

func TestConfigValidation(t *testing.T) {
	if _, err := New(Config{}); err == nil {
		t.Fatal("expected error for empty config")
	}
	if _, err := New(Config{
		PrimaryURL:   "ftp://bad.example.com",
		LocalURL:     "http://127.0.0.1:3000",
		ContestID:    testContestID,
		PrimaryToken: "tok",
	}); err == nil {
		t.Fatal("expected error for non-http primary URL")
	}
	if _, err := New(Config{
		PrimaryURL:   "https://cloud.example.com",
		LocalURL:     "http://127.0.0.1:3000",
		ContestID:    "not-a-uuid",
		PrimaryToken: "tok",
	}); err == nil {
		t.Fatal("expected error for non-uuid contestId")
	}
}

func TestBidirectionalSyncAndZeroIdlePulls(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok-p")
	local := newFakeArenaNode("lan-1", "tok-l")

	// Seed 5 events on primary and 3 events on local (batchLimit=2 forces pagination).
	for i := int64(1); i <= 5; i++ {
		primary.addEvent(clusterEvent{
			EventID:      fmt.Sprintf("ev-p-%d", i),
			OriginNodeID: "cloud-1",
			OriginSeq:    i,
			EventType:    "submission_created",
			HlcTs:        fmt.Sprintf("000000000010%d:0000:cloud-1", i),
			Payload:      map[string]any{"n": i},
		})
	}
	for i := int64(1); i <= 3; i++ {
		local.addEvent(clusterEvent{
			EventID:      fmt.Sprintf("ev-l-%d", i),
			OriginNodeID: "lan-1",
			OriginSeq:    i,
			EventType:    "submission_created",
			HlcTs:        fmt.Sprintf("000000000020%d:0000:lan-1", i),
			Payload:      map[string]any{"n": i},
		})
	}

	pSrv := httptest.NewServer(primary.handler())
	defer pSrv.Close()
	lSrv := httptest.NewServer(local.handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok-p",
		LocalToken:     "tok-l",
		BatchLimit:     2,
		MerkleInterval: time.Hour,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	res1, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce #1: %v", err)
	}
	if res1.EventsPulled != 5 || res1.EventsPushed != 3 {
		t.Fatalf("expected pulled=5 pushed=3, got pulled=%d pushed=%d", res1.EventsPulled, res1.EventsPushed)
	}
	if primary.eventCount() != 8 || local.eventCount() != 8 {
		t.Fatalf("expected 8 converged events on both nodes, got primary=%d local=%d", primary.eventCount(), local.eventCount())
	}

	// Second tick when caught up should make ZERO event pulls!
	pullsBeforeP := primary.eventPulls.Load()
	pullsBeforeL := local.eventPulls.Load()
	res2, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce #2: %v", err)
	}
	if res2.EventsPulled != 0 || res2.EventsPushed != 0 {
		t.Fatalf("expected 0 events on idle tick, got pulled=%d pushed=%d", res2.EventsPulled, res2.EventsPushed)
	}
	if primary.eventPulls.Load() != pullsBeforeP || local.eventPulls.Load() != pullsBeforeL {
		t.Fatalf("expected zero /api/cluster/events calls when watermarks already match")
	}
}

func TestFourLevelCasSnapshotSyncAndSkipWhenUnchanged(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok-shared")
	local := newFakeArenaNode("lan-1", "tok-shared")

	inHash := primary.putBlob([]byte("10 20\n"))
	ansHash := primary.putBlob([]byte("30\n"))
	pdfHash := primary.putBlob([]byte("%PDF-1.4 mock"))
	checkerHash := primary.putBlob([]byte("#include \"testlib.h\"\n"))
	grpBytes, _ := json.Marshal(map[string]any{
		"schema": 1,
		"name":   "secret",
		"cases": []map[string]any{
			{"ordinal": 1, "name": "01", "inHash": inHash, "ansHash": ansHash},
		},
	})
	grpHash := primary.putBlob(grpBytes)
	manifestJSON := map[string]any{
		"schema":           1,
		"statementPdfHash": pdfHash,
		"checker": map[string]any{
			"kind":  "custom",
			"files": []map[string]any{{"path": "checker.cpp", "sha256": checkerHash}},
		},
		"groups": []map[string]any{
			{"name": "secret", "treeHash": grpHash, "count": 1},
		},
	}
	manifestBytes, _ := json.Marshal(manifestJSON)
	manifestHash := primary.putBlob(manifestBytes)

	primary.snapshotHash = manifestHash
	primary.revisions = []map[string]any{
		{"manifestSha256": manifestHash, "manifestJson": manifestJSON},
	}

	pSrv := httptest.NewServer(primary.handler())
	defer pSrv.Close()
	lSrv := httptest.NewServer(local.handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok-shared",
		MerkleInterval: time.Hour,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	res, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce: %v", err)
	}
	if res.CasBlobsSynced != 6 {
		t.Fatalf("expected 6 CAS blobs synced (manifest,pdf,checker,group,in,ans), got %d", res.CasBlobsSynced)
	}
	for name, h := range map[string]string{
		"manifest": manifestHash, "pdf": pdfHash, "checker": checkerHash,
		"group": grpHash, "in": inHash, "ans": ansHash,
	} {
		if !local.hasBlob(h) {
			t.Fatalf("local missing expected CAS blob %s (%s)", name, h)
		}
	}

	// Second tick with unchanged snapshotHash should NOT re-sync CAS!
	putsBefore := local.casPuts.Load()
	res2, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce #2: %v", err)
	}
	if res2.CasBlobsSynced != 0 || local.casPuts.Load() != putsBefore {
		t.Fatalf("expected CAS sync skipped when snapshotHash unchanged")
	}
}

func TestMerkleAntiEntropyRepairsOutOfOrderGapAndPartitionRecovery(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok")
	local := newFakeArenaNode("lan-1", "tok")

	// Simulate an out-of-order gap: both nodes have seq 2 (so watermarks match at 2!),
	// but local is missing seq 1 in bucket 0.
	ev1 := clusterEvent{
		EventID: "ev-gap-1", OriginNodeID: "cloud-1", OriginSeq: 1,
		EventType: "submission_created", HlcTs: "0000000000101:0000:cloud-1",
		Payload: map[string]any{"x": 1},
	}
	ev2 := clusterEvent{
		EventID: "ev-gap-2", OriginNodeID: "cloud-1", OriginSeq: 2,
		EventType: "submission_created", HlcTs: "0000000000102:0000:cloud-1",
		Payload: map[string]any{"x": 2},
	}
	primary.addEvent(ev1)
	primary.addEvent(ev2)
	local.addEvent(ev2)

	pSrv := httptest.NewServer(primary.handler())
	defer pSrv.Close()
	lSrv := httptest.NewServer(local.handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok",
		ActiveInterval: 20 * time.Millisecond,
		IdleInterval:   40 * time.Millisecond,
		MerkleInterval: time.Hour,
		MaxBackoff:     50 * time.Millisecond,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	// Simulate partition outage first, then heal!
	primary.down.Store(true)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- syncer.Run(ctx) }()

	// Wait until outage is recorded and /healthz returns 503.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if syncer.Stats().ConsecutiveErrors > 0 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	rr := httptest.NewRecorder()
	syncer.HealthHandler().ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rr.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected /healthz 503 during partition, got %d", rr.Code)
	}

	// Heal network: Run() must immediately trigger post-outage Merkle repair and heal ev-gap-1!
	primary.down.Store(false)
	deadline = time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if local.eventCount() == 2 && syncer.Stats().Healthy && syncer.Stats().ReconnectCount >= 1 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	<-done

	if local.eventCount() != 2 {
		t.Fatalf("expected Merkle repair to heal missing gap event; local has %d events", local.eventCount())
	}
	st := syncer.Stats()
	if !st.Healthy || st.ReconnectCount < 1 || st.MerkleRepairs < 1 {
		t.Fatalf("unexpected post-heal stats: %+v", st)
	}
	rr2 := httptest.NewRecorder()
	syncer.HealthHandler().ServeHTTP(rr2, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rr2.Code != http.StatusOK {
		t.Fatalf("expected /healthz 200 after heal, got %d", rr2.Code)
	}
}

func TestRejectsURLCredentials(t *testing.T) {
	if _, err := New(Config{
		PrimaryURL:   "https://user:secret@cloud.example.com",
		LocalURL:     "http://127.0.0.1:3000",
		ContestID:    testContestID,
		PrimaryToken: "tok",
	}); err == nil {
		t.Fatal("expected error when primary URL contains embedded userinfo")
	}
}

func TestCas413ChunkBisectionAnd403MissingFallback(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok")
	local := newFakeArenaNode("lan-1", "tok")

	h1 := primary.putBlob([]byte("blob-one"))
	h2 := primary.putBlob([]byte("blob-two"))
	h3 := primary.putBlob([]byte("blob-three"))

	var p413Count atomic.Int64
	pSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cas/fetch-batch" {
			raw, _ := io.ReadAll(r.Body)
			var req struct {
				Hashes []string `json:"hashes"`
			}
			_ = json.Unmarshal(raw, &req)
			if len(req.Hashes) > 1 {
				p413Count.Add(1)
				http.Error(w, "batch too large", http.StatusRequestEntityTooLarge)
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(raw))
		}
		primary.handler().ServeHTTP(w, r)
	}))
	defer pSrv.Close()

	lSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cas/missing" {
			// Simulate contest-scoped local token before revision is indexed in local DB.
			http.Error(w, `{"ok":false,"error":"forbidden"}`, http.StatusForbidden)
			return
		}
		local.handler().ServeHTTP(w, r)
	}))
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:   pSrv.URL,
		LocalURL:     lSrv.URL,
		ContestID:    testContestID,
		PrimaryToken: "tok",
		Logger:       log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	transferred, err := syncer.transferMissingCasHashes(context.Background(), []string{h1, h2, h3})
	if err != nil {
		t.Fatalf("transferMissingCasHashes failed: %v", err)
	}
	if transferred != 3 || p413Count.Load() == 0 {
		t.Fatalf("expected 3 blobs transferred via 413 bisection, got transferred=%d p413=%d", transferred, p413Count.Load())
	}
	for _, h := range []string{h1, h2, h3} {
		if !local.hasBlob(h) {
			t.Fatalf("local missing bisected blob %s", h)
		}
	}
}

func TestCasMissingHeaderDoesNotAdvanceSnapshotOrBlockEventSync(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok")
	local := newFakeArenaNode("lan-1", "tok")

	primary.snapshotHash = strings.Repeat("a", 64)
	primary.revisions = []map[string]any{
		{"manifestSha256": primary.snapshotHash, "manifestJson": map[string]any{}},
	}
	primary.addEvent(clusterEvent{
		EventID: "ev-live-1", OriginNodeID: "cloud-1", OriginSeq: 1,
		EventType: "submission_created", HlcTs: "0000000000101:0000:cloud-1",
		Payload: map[string]any{"x": 1},
	})

	pSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cas/fetch-batch" {
			w.Header().Set("X-Pxl-Cas-Compression", "none")
			w.Header().Set("X-Pxl-Cas-Missing", "1")
			w.WriteHeader(http.StatusOK)
			return
		}
		primary.handler().ServeHTTP(w, r)
	}))
	defer pSrv.Close()
	lSrv := httptest.NewServer(local.handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok",
		MerkleInterval: time.Hour,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	res, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce should not fail live event sync when CAS fails: %v", err)
	}
	if res.CasError == nil {
		t.Fatal("expected CasError when X-Pxl-Cas-Missing > 0")
	}
	if res.EventsPulled != 1 || local.eventCount() != 1 {
		t.Fatalf("expected live event sync to succeed despite CAS error; pulled=%d local=%d", res.EventsPulled, local.eventCount())
	}
	if syncer.Stats().SnapshotHash != "" {
		t.Fatalf("lastSyncedSnapshot must NOT advance on incomplete CAS sync, got %q", syncer.Stats().SnapshotHash)
	}
}

func TestMultiTickMerkleRepairOver64Buckets(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok")
	local := newFakeArenaNode("lan-1", "tok")

	// Seed 70 distinct buckets (seq 1, 101, 201, ..., 6901) on primary; local has only the highest seq (6901)
	// so top watermarks match (6901 == 6901) and Merkle anti-entropy must heal 69 missing buckets across 2 ticks!
	for b := 0; b < 70; b++ {
		seq := int64(b*100 + 1)
		ev := clusterEvent{
			EventID: fmt.Sprintf("ev-b-%d", b), OriginNodeID: "cloud-1", OriginSeq: seq,
			EventType: "submission_created", HlcTs: fmt.Sprintf("%013d:0000:cloud-1", seq),
			Payload: map[string]any{"b": b},
		}
		primary.addEvent(ev)
		if b == 69 {
			local.addEvent(ev)
		}
	}

	pSrv := httptest.NewServer(primary.handler())
	defer pSrv.Close()
	lSrv := httptest.NewServer(local.handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok",
		MerkleInterval: time.Hour,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	res1, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce #1: %v", err)
	}
	if !res1.MerkleHasMore || res1.MerkleRepairs != 64 {
		t.Fatalf("expected tick 1 to repair 64 buckets with hasMore=true, got repairs=%d hasMore=%v", res1.MerkleRepairs, res1.MerkleHasMore)
	}

	// Tick 2 must immediately continue repairing the remaining 5 buckets without waiting MerkleInterval!
	res2, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce #2: %v", err)
	}
	if res2.MerkleHasMore || res2.MerkleRepairs != 5 || local.eventCount() != 70 {
		t.Fatalf("expected tick 2 to finish remaining 5 buckets (total 70), got repairs=%d hasMore=%v local=%d",
			res2.MerkleRepairs, res2.MerkleHasMore, local.eventCount())
	}
}

func TestRemotePrimaryRequiresHTTPSUnlessOptedIn(t *testing.T) {
	if _, err := New(Config{
		PrimaryURL:   "http://arena.psutacm.com",
		LocalURL:     "http://127.0.0.1:3000",
		ContestID:    testContestID,
		PrimaryToken: "tok",
	}); err == nil {
		t.Fatal("expected plaintext remote PrimaryURL to be rejected by default")
	}
	if _, err := New(Config{
		PrimaryURL:           "http://arena.psutacm.com",
		LocalURL:             "http://127.0.0.1:3000",
		ContestID:            testContestID,
		PrimaryToken:         "tok",
		AllowInsecurePrimary: true,
	}); err != nil {
		t.Fatalf("expected AllowInsecurePrimary to allow http remote primary: %v", err)
	}
}

func TestRedirectBlockedAndTamperedCasHashRejected(t *testing.T) {
	redirectHit := atomic.Bool{}
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirectHit.Store(true)
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	pSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/leak", http.StatusFound)
	}))
	defer pSrv.Close()
	lSrv := httptest.NewServer(newFakeArenaNode("lan-1", "tok").handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:   pSrv.URL,
		LocalURL:     lSrv.URL,
		ContestID:    testContestID,
		PrimaryToken: "tok",
		Logger:       log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if _, err := syncer.SyncOnce(context.Background()); err == nil {
		t.Fatal("expected error on 302 redirect response")
	}
	if redirectHit.Load() {
		t.Fatal("redirect target was contacted; Bearer token could have leaked")
	}

	// Tampered CAS frame must fail SHA-256 verification.
	var framed bytes.Buffer
	fakeHash := sha256.Sum256([]byte("expected-bytes"))
	framed.Write(fakeHash[:])
	var lenBuf [4]byte
	binary.BigEndian.PutUint32(lenBuf[:], uint32(len("tampered-bytes")))
	framed.Write(lenBuf[:])
	framed.WriteString("tampered-bytes")
	if _, err := decodeCasBatchFrames(framed.Bytes(), "none"); err == nil {
		t.Fatal("expected tampered CAS frame to fail hash verification")
	}
}

func TestCasFailureBackoffSkipsImmediateRetry(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok")
	local := newFakeArenaNode("lan-1", "tok")
	primary.snapshotHash = strings.Repeat("b", 64)
	primary.revisions = []map[string]any{
		{"manifestSha256": primary.snapshotHash, "manifestJson": map[string]any{}},
	}

	var snapHits atomic.Int64
	pSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cluster/snapshot" {
			snapHits.Add(1)
		}
		if r.URL.Path == "/api/cas/fetch-batch" {
			http.Error(w, "storage hiccup", http.StatusInternalServerError)
			return
		}
		primary.handler().ServeHTTP(w, r)
	}))
	defer pSrv.Close()
	lSrv := httptest.NewServer(local.handler())
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok",
		CasRetryBase:   time.Minute,
		MerkleInterval: time.Hour,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	res1, err := syncer.SyncOnce(context.Background())
	if err != nil || res1.CasError == nil {
		t.Fatalf("expected tick 1 CAS error without failing tick: err=%v casErr=%v", err, res1.CasError)
	}
	// Tick 2 immediately after must skip snapshot retry due to CasRetryBase backoff.
	res2, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("tick 2 failed: %v", err)
	}
	if res2.CasError != nil || snapHits.Load() != 1 {
		t.Fatalf("expected CAS retry to back off on tick 2, snapHits=%d casErr=%v", snapHits.Load(), res2.CasError)
	}
}

func TestZeroInsertWatermarkAndMerkleGuard(t *testing.T) {
	primary := newFakeArenaNode("cloud-1", "tok")
	local := newFakeArenaNode("lan-1", "tok")
	primary.addEvent(clusterEvent{
		EventID: "ev-dup-1", OriginNodeID: "cloud-1", OriginSeq: 1,
		EventType: "submission_created", HlcTs: "0000000000101:0000:cloud-1",
		Payload: map[string]any{},
	})

	pSrv := httptest.NewServer(primary.handler())
	defer pSrv.Close()
	// Local accepts POST /api/cluster/events with inserted=0 (simulating origin mismatch / duplicate).
	lSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cluster/events" && r.Method == http.MethodPost {
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "received": 1, "inserted": 0, "materialized": 0})
			return
		}
		local.handler().ServeHTTP(w, r)
	}))
	defer lSrv.Close()

	syncer, err := New(Config{
		PrimaryURL:     pSrv.URL,
		LocalURL:       lSrv.URL,
		ContestID:      testContestID,
		PrimaryToken:   "tok",
		MerkleInterval: time.Hour,
		Logger:         log.New(io.Discard, "", 0),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	res, err := syncer.SyncOnce(context.Background())
	if err != nil {
		t.Fatalf("SyncOnce: %v", err)
	}
	if res.EventsPulled != 0 {
		t.Fatalf("expected EventsPulled=0 when receiver inserted 0 events, got %d", res.EventsPulled)
	}
}

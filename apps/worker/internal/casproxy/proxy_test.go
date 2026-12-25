package casproxy

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/client"
)

func TestLanCasProxySingleflightAndAuth(t *testing.T) {
	// Create 4 secret blobs (manifest + 3 testcases) stored on fake upstream Arena.
	blobs := map[string][]byte{}
	orderedHashes := make([]string, 0, 4)
	for _, payload := range []string{
		`{"problemId":"p1","revision":1}`,
		"input-case-1\n1 2 3\n",
		"answer-case-1\n6\n",
		"input-case-2\n10 20 30\n",
	} {
		h := cas.SHA256Hex([]byte(payload))
		blobs[h] = []byte(payload)
		orderedHashes = append(orderedHashes, h)
	}
	manifestHash := orderedHashes[0]
	const contestID = "contest-1"
	const validToken = "pxl_wrk_valid_campus_token"
	const wrongScopeToken = "pxl_wrk_other_contest_token"

	var upstreamFetchBatchCalls atomic.Int32
	var upstreamObjectCalls atomic.Int32
	var mu sync.Mutex
	upstreamBlobFetchCounts := map[string]int{}

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		switch r.URL.Path {
		case "/api/judge-workers/prewarm":
			if auth == "Bearer "+validToken {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ok": true,
					"targets": []map[string]any{
						{
							"contestId":      contestID,
							"problemId":      "p1",
							"letter":         "A",
							"manifestSha256": manifestHash,
							"orderedHashes":  orderedHashes,
						},
					},
				})
				return
			}
			if auth == "Bearer "+wrongScopeToken {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ok":      true,
					"targets": []map[string]any{},
				})
				return
			}
			http.Error(w, `{"ok":false,"error":"unauthorized"}`, http.StatusUnauthorized)
			return

		case "/api/cas/fetch-batch":
			if auth != "Bearer "+validToken {
				http.Error(w, `{"ok":false,"error":"forbidden"}`, http.StatusForbidden)
				return
			}
			// Simulate cloud WAN latency so all 12 concurrent campus workers overlap in-flight!
			time.Sleep(40 * time.Millisecond)
			upstreamFetchBatchCalls.Add(1)
			var req struct {
				ContestID string   `json:"contestId"`
				Hashes    []string `json:"hashes"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)

			var raw bytes.Buffer
			var hdr [36]byte
			mu.Lock()
			for _, h := range req.Hashes {
				data, ok := blobs[h]
				if !ok {
					continue
				}
				upstreamBlobFetchCounts[h]++
				rawHash, _ := hex.DecodeString(h)
				copy(hdr[0:32], rawHash)
				binary.BigEndian.PutUint32(hdr[32:36], uint32(len(data)))
				raw.Write(hdr[:])
				raw.Write(data)
			}
			mu.Unlock()

			var gzBuf bytes.Buffer
			gz := gzip.NewWriter(&gzBuf)
			_, _ = gz.Write(raw.Bytes())
			_ = gz.Close()
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Pxl-Cas-Compression", "gzip")
			_, _ = w.Write(gzBuf.Bytes())
			return

		case "/api/cas/manifest-pack":
			http.Error(w, `{"ok":false,"error":"forbidden"}`, http.StatusForbidden)
			return

		default:
			if r.URL.Path == "/api/cas/objects/"+orderedHashes[1] {
				if auth != "Bearer "+validToken {
					http.Error(w, "forbidden", http.StatusForbidden)
					return
				}
				upstreamObjectCalls.Add(1)
				_, _ = w.Write(blobs[orderedHashes[1]])
				return
			}
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	proxyStore, err := cas.Open(t.TempDir(), 64*1024*1024)
	if err != nil {
		t.Fatalf("open proxy cas: %v", err)
	}
	proxy, err := New(context.Background(), upstream.URL, proxyStore)
	if err != nil {
		t.Fatalf("new casproxy: %v", err)
	}
	lanServer := httptest.NewServer(proxy.Handler())
	defer lanServer.Close()

	// 1. Launch 12 concurrent campus workers requesting the exact same problem manifest pack!
	const workers = 12
	var wg sync.WaitGroup
	errCh := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			cli, err := client.New([]string{lanServer.URL}, validToken)
			if err != nil {
				errCh <- err
				return
			}
			wStore, err := cas.Open(t.TempDir(), 16*1024*1024)
			if err != nil {
				errCh <- err
				return
			}
			body, enc, status, err := cli.FetchManifestPack(context.Background(), contestID, manifestHash, "")
			if err != nil {
				errCh <- err
				return
			}
			if status != http.StatusOK {
				errCh <- io.ErrUnexpectedEOF
				return
			}
			n, err := wStore.UnpackBatch(body, enc)
			if err != nil || n != len(orderedHashes) {
				errCh <- io.ErrShortWrite
				return
			}
			// Second request with complete bitset must return 204 No Content!
			bits, allPresent := wStore.EncodeHaveBitset(orderedHashes)
			if !allPresent {
				errCh <- io.ErrShortBuffer
				return
			}
			_, _, status2, err := cli.FetchManifestPack(context.Background(), contestID, manifestHash, base64.StdEncoding.EncodeToString(bits))
			if err != nil || status2 != http.StatusNoContent {
				errCh <- io.ErrUnexpectedEOF
				return
			}
		}(i)
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent worker failed: %v", err)
	}

	// Verify EXACTLY ONE upstream fetch per unique SHA-256 blob across all 12 workers!
	mu.Lock()
	for _, h := range orderedHashes {
		if got := upstreamBlobFetchCounts[h]; got != 1 {
			t.Fatalf("expected exactly 1 upstream fetch for blob %s across 12 workers, got %d", h, got)
		}
	}
	mu.Unlock()
	if got := upstreamFetchBatchCalls.Load(); got != 1 {
		t.Fatalf("expected 1 coalesced upstream fetch-batch call, got %d", got)
	}

	// 2. Verify ETag + 304 Not Modified on GET /api/cas/objects/{hash} served from local NVMe with 0 upstream object calls.
	req, _ := http.NewRequest(http.MethodGet, lanServer.URL+"/api/cas/objects/"+orderedHashes[1], nil)
	req.Header.Set("Authorization", "Bearer "+validToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("get object: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != string(blobs[orderedHashes[1]]) {
		t.Fatalf("unexpected object response: status=%d body=%q", resp.StatusCode, string(body))
	}
	if resp.Header.Get("ETag") != `"`+orderedHashes[1]+`"` {
		t.Fatalf("missing ETag header: %q", resp.Header.Get("ETag"))
	}
	if upstreamObjectCalls.Load() != 0 {
		t.Fatalf("expected 0 upstream object calls for NVMe-cached blob, got %d", upstreamObjectCalls.Load())
	}

	req304, _ := http.NewRequest(http.MethodGet, lanServer.URL+"/api/cas/objects/"+orderedHashes[1], nil)
	req304.Header.Set("Authorization", "Bearer "+validToken)
	req304.Header.Set("If-None-Match", `"`+orderedHashes[1]+`"`)
	resp304, err := http.DefaultClient.Do(req304)
	if err != nil {
		t.Fatalf("get object 304: %v", err)
	}
	_ = resp304.Body.Close()
	if resp304.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified, got %d", resp304.StatusCode)
	}

	// 3. Security: unauthenticated AND wrong-contest-scoped callers MUST NEVER receive cached secret blobs!
	unauthReq, _ := http.NewRequest(http.MethodGet, lanServer.URL+"/api/cas/objects/"+orderedHashes[1], nil)
	unauthResp, err := http.DefaultClient.Do(unauthReq)
	if err != nil {
		t.Fatalf("unauth request error: %v", err)
	}
	_ = unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated object read, got %d", unauthResp.StatusCode)
	}

	wrongReq, _ := http.NewRequest(http.MethodGet, lanServer.URL+"/api/cas/objects/"+orderedHashes[1], nil)
	wrongReq.Header.Set("Authorization", "Bearer "+wrongScopeToken)
	wrongResp, err := http.DefaultClient.Do(wrongReq)
	if err != nil {
		t.Fatalf("wrong scope request error: %v", err)
	}
	_ = wrongResp.Body.Close()
	if wrongResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-contest scoped token, got %d", wrongResp.StatusCode)
	}

	// 4. Healthz returns telemetry stats, and non-worker paths like /admin return 404 (no open proxy!).
	hResp, err := http.Get(lanServer.URL + "/healthz")
	if err != nil {
		t.Fatalf("healthz failed: %v", err)
	}
	_ = hResp.Body.Close()
	if hResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /healthz, got %d", hResp.StatusCode)
	}
	adminResp, err := http.Get(lanServer.URL + "/admin")
	if err != nil {
		t.Fatalf("admin probe failed: %v", err)
	}
	_ = adminResp.Body.Close()
	if adminResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on non-worker path /admin, got %d", adminResp.StatusCode)
	}
}

func TestLanCasProxy413BisectAnd502Failover(t *testing.T) {
	b1 := []byte("blob-one-payload")
	b2 := []byte("blob-two-payload")
	h1 := cas.SHA256Hex(b1)
	h2 := cas.SHA256Hex(b2)
	const token = "pxl_wrk_bisect_token"
	const cid = "contest-bisect"

	var bisectCount atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/judge-workers/prewarm" {
			if r.Header.Get("Authorization") == "Bearer fail-503" {
				time.Sleep(25 * time.Millisecond)
				http.Error(w, "upstream down", http.StatusServiceUnavailable)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok": true,
				"targets": []map[string]any{
					{
						"contestId":      cid,
						"problemId":      "p1",
						"letter":         "A",
						"manifestSha256": h1,
						"orderedHashes":  []string{h1, h2},
					},
				},
			})
			return
		}
		if r.URL.Path == "/api/cas/fetch-batch" {
			var req struct {
				Hashes []string `json:"hashes"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			// Simulate Arena's 32 MiB 413 cap when >1 hash is requested together.
			if len(req.Hashes) > 1 {
				bisectCount.Add(1)
				http.Error(w, "batch too large", http.StatusRequestEntityTooLarge)
				return
			}
			var raw bytes.Buffer
			var hdr [36]byte
			for _, h := range req.Hashes {
				data := b1
				if h == h2 {
					data = b2
				}
				rawHash, _ := hex.DecodeString(h)
				copy(hdr[0:32], rawHash)
				binary.BigEndian.PutUint32(hdr[32:36], uint32(len(data)))
				raw.Write(hdr[:])
				raw.Write(data)
			}
			w.Header().Set("X-Pxl-Cas-Compression", "none")
			_, _ = w.Write(raw.Bytes())
			return
		}
		http.NotFound(w, r)
	}))
	defer upstream.Close()

	store, err := cas.Open(t.TempDir(), 16*1024*1024)
	if err != nil {
		t.Fatalf("open cas: %v", err)
	}
	proxy, err := New(context.Background(), upstream.URL, store)
	if err != nil {
		t.Fatalf("new proxy: %v", err)
	}
	lan := httptest.NewServer(proxy.Handler())
	defer lan.Close()

	// 1. FetchManifestPack must transparently bisect on upstream 413 and return both blobs!
	cli, _ := client.New([]string{lan.URL}, token)
	body, enc, status, err := cli.FetchManifestPack(context.Background(), cid, h1, "")
	if err != nil || status != http.StatusOK {
		t.Fatalf("expected 413 bisect success, got status=%d err=%v", status, err)
	}
	if bisectCount.Load() == 0 {
		t.Fatal("expected upstream 413 bisection to trigger")
	}
	wStore, _ := cas.Open(t.TempDir(), 16*1024*1024)
	n, err := wStore.UnpackBatch(body, enc)
	if err != nil || n != 2 {
		t.Fatalf("expected 2 unpacked blobs after bisect, got n=%d err=%v", n, err)
	}

	// 2. Single-object cache miss with ?contestId= MUST propagate ?contestId= upstream (contest-scoped worker tokens!).
	b3 := []byte("scoped-object-payload")
	h3 := cas.SHA256Hex(b3)
	var seenContestQuery atomic.Value
	scopedUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/judge-workers/prewarm":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok": true,
				"targets": []map[string]any{
					{
						"contestId":      cid,
						"problemId":      "p1",
						"letter":         "A",
						"manifestSha256": h3,
						"orderedHashes":  []string{h3},
					},
				},
			})
		case "/api/cas/objects/" + h3:
			gotCID := r.URL.Query().Get("contestId")
			seenContestQuery.Store(gotCID)
			if gotCID != cid {
				http.Error(w, "missing contestId", http.StatusForbidden)
				return
			}
			_, _ = w.Write(b3)
		default:
			http.NotFound(w, r)
		}
	}))
	defer scopedUpstream.Close()

	scopedStore, _ := cas.Open(t.TempDir(), 16*1024*1024)
	scopedProxy, _ := New(context.Background(), scopedUpstream.URL, scopedStore)
	scopedLan := httptest.NewServer(scopedProxy.Handler())
	defer scopedLan.Close()

	objReq, _ := http.NewRequest(http.MethodGet, scopedLan.URL+"/api/cas/objects/"+h3+"?contestId="+cid, nil)
	objReq.Header.Set("Authorization", "Bearer "+token)
	objResp, err := http.DefaultClient.Do(objReq)
	if err != nil {
		t.Fatalf("scoped object miss failed: %v", err)
	}
	objBody, _ := io.ReadAll(objResp.Body)
	_ = objResp.Body.Close()
	if objResp.StatusCode != http.StatusOK || string(objBody) != string(b3) {
		t.Fatalf("expected 200 with scoped object body, got status=%d body=%q", objResp.StatusCode, string(objBody))
	}
	if got, _ := seenContestQuery.Load().(string); got != cid {
		t.Fatalf("expected upstream object request to receive contestId=%q, got %q", cid, got)
	}

	// 3. Coalesced upstream 503 outage must propagate 503 (NOT 401!) to all concurrent waiters so MultiArenaClient fails over!
	var wg sync.WaitGroup
	statuses := make([]int, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			req, _ := http.NewRequest(http.MethodGet, lan.URL+"/api/cas/objects/"+h1, nil)
			req.Header.Set("Authorization", "Bearer fail-503")
			resp, rErr := http.DefaultClient.Do(req)
			if rErr == nil {
				statuses[idx] = resp.StatusCode
				_ = resp.Body.Close()
			}
		}(i)
	}
	wg.Wait()
	for i, st := range statuses {
		if st != http.StatusServiceUnavailable {
			t.Fatalf("waiter %d expected 503 for failover, got %d", i, st)
		}
	}
}

func TestPrewarmPassThroughForwardsPeerHeaders(t *testing.T) {
	var gotPeerURL, gotPeerSite atomic.Value
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/judge-workers/prewarm" {
			http.NotFound(w, r)
			return
		}
		gotPeerURL.Store(r.Header.Get("X-Pxl-Peer-Url"))
		gotPeerSite.Store(r.Header.Get("X-Pxl-Peer-Site"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":      true,
			"targets": []any{},
			"peers": []map[string]any{
				{"workerId": "w2", "peerUrl": "http://192.168.1.25:8092", "peerSite": "psut-lab-a"},
			},
			"peerAuthTokens": map[string]string{
				"current":  "tok-cur",
				"previous": "tok-prev",
			},
		})
	}))
	defer upstream.Close()

	store, err := cas.Open(t.TempDir(), 16*1024*1024)
	if err != nil {
		t.Fatalf("open cas: %v", err)
	}
	proxy, err := New(context.Background(), upstream.URL, store)
	if err != nil {
		t.Fatalf("new casproxy: %v", err)
	}
	lan := httptest.NewServer(proxy.Handler())
	defer lan.Close()

	cli, err := client.New([]string{lan.URL}, "pxl_wrk_test_token")
	if err != nil {
		t.Fatalf("new client: %v", err)
	}
	resp, err := cli.FetchPrewarmTargets(context.Background(), "http://192.168.1.24:8092", "psut-lab-a")
	if err != nil {
		t.Fatalf("fetch prewarm through cas-proxy: %v", err)
	}
	if got, _ := gotPeerURL.Load().(string); got != "http://192.168.1.24:8092" {
		t.Fatalf("upstream X-Pxl-Peer-Url = %q, want http://192.168.1.24:8092", got)
	}
	if got, _ := gotPeerSite.Load().(string); got != "psut-lab-a" {
		t.Fatalf("upstream X-Pxl-Peer-Site = %q, want psut-lab-a", got)
	}
	if len(resp.Peers) != 1 || resp.Peers[0].PeerSite != "psut-lab-a" {
		t.Fatalf("expected proxied peers with peerSite, got %+v", resp.Peers)
	}
	if resp.PeerAuthTokens == nil || resp.PeerAuthTokens.Current != "tok-cur" {
		t.Fatalf("expected proxied peerAuthTokens, got %+v", resp.PeerAuthTokens)
	}
}


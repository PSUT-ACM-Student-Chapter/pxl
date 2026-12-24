package client

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMultiEndpointFailoverAndStaleEpoch(t *testing.T) {
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer bad.Close()

	good := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok-1" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.URL.Path == "/api/judge-workers/heartbeat" {
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"ok":false,"stale":true,"error":"revoked"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true,"worker":{"workerId":"w1","pool":"official","status":"online","cpuScaleMilli":1000,"leaseTtlMs":15000}}`))
	}))
	defer good.Close()

	cli, err := New([]string{bad.URL, good.URL}, "tok-1")
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	reg, err := cli.Register(context.Background(), RegisterRequest{Name: "test", Pool: "official", Slots: 2})
	if err != nil || !reg.OK || reg.Worker.WorkerID != "w1" {
		t.Fatalf("expected failover register success, got %+v err=%v", reg, err)
	}

	err = cli.Heartbeat(context.Background(), HeartbeatRequest{JobID: "j1", AttemptEpoch: 1, Stage: "running"})
	if !errors.Is(err, ErrStaleEpoch) {
		t.Fatalf("expected ErrStaleEpoch on 409, got %v", err)
	}
}

func TestClaimedJobsBackwardCompatAndPostResultClassification(t *testing.T) {
	// Legacy single-job response
	r1 := &ClaimResponse{Job: &ClaimedJob{JobID: "j1"}}
	if got := r1.ClaimedJobs(); len(got) != 1 || got[0].JobID != "j1" {
		t.Fatalf("expected legacy single job, got %+v", got)
	}
	// Multi-job batch response with nil entry filtered
	r2 := &ClaimResponse{
		Job:  &ClaimedJob{JobID: "j1"},
		Jobs: []*ClaimedJob{{JobID: "j1"}, nil, {JobID: "j2"}},
	}
	if got := r2.ClaimedJobs(); len(got) != 2 || got[1].JobID != "j2" {
		t.Fatalf("expected 2 non-nil batched jobs, got %+v", got)
	}

	var nextCode int
	var nextBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(nextCode)
		_, _ = w.Write([]byte(nextBody))
	}))
	defer srv.Close()

	cli, err := New([]string{srv.URL}, "tok-1")
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	// 404 (e.g. proxy restart) must be retryable (NOT ErrPermanentReject)
	nextCode, nextBody = http.StatusNotFound, "404 page not found"
	if _, err := cli.PostResult(context.Background(), ResultRequest{JobID: "j1"}); errors.Is(err, ErrPermanentReject) || err == nil {
		t.Fatalf("expected retryable error on 404, got %v", err)
	}

	// 413 Request Entity Too Large must be ErrPermanentReject
	nextCode, nextBody = http.StatusRequestEntityTooLarge, `{"ok":false,"error":"too large"}`
	if _, err := cli.PostResult(context.Background(), ResultRequest{JobID: "j1"}); !errors.Is(err, ErrPermanentReject) {
		t.Fatalf("expected ErrPermanentReject on 413, got %v", err)
	}

	// 400 with Arena JSON error must be ErrPermanentReject
	nextCode, nextBody = http.StatusBadRequest, `{"ok":false,"error":"invalid payload"}`
	if _, err := cli.PostResult(context.Background(), ResultRequest{JobID: "j1"}); !errors.Is(err, ErrPermanentReject) {
		t.Fatalf("expected ErrPermanentReject on Arena 400 JSON, got %v", err)
	}

	// 503 must be retryable
	nextCode, nextBody = http.StatusServiceUnavailable, `{"ok":false,"error":"restarting"}`
	if _, err := cli.PostResult(context.Background(), ResultRequest{JobID: "j1"}); errors.Is(err, ErrPermanentReject) || err == nil {
		t.Fatalf("expected retryable error on 503, got %v", err)
	}
}

func TestLanVsWanCompressionAndFailover(t *testing.T) {
	if got := preferredCasCompressionForEndpoint("http://10.0.0.10:8090"); got != "none" {
		t.Fatalf("expected LAN RFC1918 http endpoint to choose none, got %q", got)
	}
	if got := preferredCasCompressionForEndpoint("http://127.0.0.1:8090"); got != "none" {
		t.Fatalf("expected loopback http endpoint to choose none, got %q", got)
	}
	if got := preferredCasCompressionForEndpoint("https://judge.psutacm.com"); got != "gzip" {
		t.Fatalf("expected WAN https endpoint to choose gzip, got %q", got)
	}
	if got := preferredCasCompressionForEndpoint("https://10.0.0.10:8443"); got != "gzip" {
		t.Fatalf("expected https LAN endpoint to choose gzip, got %q", got)
	}

	// Verify doFailoverDynamic rebuilds request body per attempted endpoint (e.g. LAN 502 -> fallback endpoint).
	var seenEndpoints []string
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer bad.Close()
	good := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer good.Close()

	cli, err := New([]string{bad.URL, good.URL}, "tok-1")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	resp, err := cli.doFailoverDynamic(context.Background(), http.MethodPost, "/api/cas/manifest-pack", func(ep string) ([]byte, error) {
		seenEndpoints = append(seenEndpoints, ep)
		return []byte(`{"compression":"` + preferredCasCompressionForEndpoint(ep) + `"}`), nil
	}, nil)
	if err != nil {
		t.Fatalf("doFailoverDynamic: %v", err)
	}
	_ = resp.Body.Close()
	if len(seenEndpoints) != 2 || seenEndpoints[0] != bad.URL || seenEndpoints[1] != good.URL {
		t.Fatalf("expected per-endpoint payload builder called for both endpoints, got %v", seenEndpoints)
	}
}

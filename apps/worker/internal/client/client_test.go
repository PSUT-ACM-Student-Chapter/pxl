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

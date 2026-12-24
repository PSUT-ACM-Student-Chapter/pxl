package toxiproxy

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func TestToxiproxyClientLifecycle(t *testing.T) {
	var mu sync.Mutex
	proxies := map[string]ProxyState{}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/proxies":
			_ = json.NewEncoder(w).Encode(proxies)
		case r.Method == http.MethodPost && r.URL.Path == "/proxies":
			var p ProxyState
			_ = json.NewDecoder(r.Body).Decode(&p)
			proxies[p.Name] = p
			w.WriteHeader(http.StatusCreated)
		case r.Method == http.MethodPost && r.URL.Path == "/proxies/lan-link":
			var patch struct {
				Enabled bool `json:"enabled"`
			}
			_ = json.NewDecoder(r.Body).Decode(&patch)
			p := proxies["lan-link"]
			p.Enabled = patch.Enabled
			proxies["lan-link"] = p
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPost && r.URL.Path == "/proxies/lan-link/toxics":
			var tx Toxic
			_ = json.NewDecoder(r.Body).Decode(&tx)
			p := proxies["lan-link"]
			p.Toxics = append(p.Toxics, tx)
			proxies["lan-link"] = p
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodDelete && r.URL.Path == "/proxies/lan-link/toxics/lag":
			w.WriteHeader(http.StatusNoContent)
		case r.Method == http.MethodPost && r.URL.Path == "/reset":
			for k, p := range proxies {
				p.Enabled = true
				p.Toxics = nil
				proxies[k] = p
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cli, err := New(srv.URL)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	ctx := context.Background()
	if err := cli.EnsureProxy(ctx, "lan-link", "0.0.0.0:18083", "arena-cloud:3000"); err != nil {
		t.Fatalf("EnsureProxy: %v", err)
	}
	if err := cli.SetEnabled(ctx, "lan-link", false); err != nil {
		t.Fatalf("SetEnabled: %v", err)
	}
	if err := cli.UpsertToxic(ctx, "lan-link", Toxic{
		Name: "lag", Type: "latency", Stream: "downstream", Toxicity: 1.0,
		Attributes: map[string]any{"latency": 300, "jitter": 50},
	}); err != nil {
		t.Fatalf("UpsertToxic: %v", err)
	}
	if err := cli.ResetAll(ctx); err != nil {
		t.Fatalf("ResetAll: %v", err)
	}
	list, err := cli.ListProxies(ctx)
	if err != nil || !list["lan-link"].Enabled || len(list["lan-link"].Toxics) != 0 {
		t.Fatalf("expected reset proxy enabled with 0 toxics, got %+v err=%v", list, err)
	}
}

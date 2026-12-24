package toxiproxy

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/safety"
)

const maxResponseBytes = 1 * 1024 * 1024

// ProxyState mirrors Shopify Toxiproxy's proxy resource.
type ProxyState struct {
	Name     string  `json:"name"`
	Listen   string  `json:"listen"`
	Upstream string  `json:"upstream"`
	Enabled  bool    `json:"enabled"`
	Toxics   []Toxic `json:"toxics"`
}

// Toxic represents an active Toxiproxy network fault.
type Toxic struct {
	Name       string         `json:"name"`
	Type       string         `json:"type"`
	Stream     string         `json:"stream"`
	Toxicity   float64        `json:"toxicity"`
	Attributes map[string]any `json:"attributes"`
}

// Client controls a Toxiproxy HTTP server for zero-root real network chaos injection.
type Client struct {
	baseURL string
	http    *http.Client
}

func New(baseURL string) (*Client, error) {
	if strings.TrimSpace(baseURL) == "" {
		return nil, nil
	}
	trimmed, err := safety.ValidateTargetURL(baseURL, "toxiproxy")
	if err != nil {
		return nil, err
	}
	return &Client{
		baseURL: trimmed,
		http: &http.Client{
			Timeout: 5 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}, nil
}

func (c *Client) Configured() bool { return c != nil && c.baseURL != "" }

func (c *Client) do(ctx context.Context, method, path string, reqBody any, out any) error {
	if !c.Configured() {
		return fmt.Errorf("toxiproxy is not configured")
	}
	var body io.Reader
	if reqBody != nil {
		raw, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return err
	}
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("toxiproxy %s %s -> HTTP %d: %s", method, path, resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return err
		}
	}
	return nil
}

func (c *Client) ListProxies(ctx context.Context) (map[string]ProxyState, error) {
	var out map[string]ProxyState
	if err := c.do(ctx, http.MethodGet, "/proxies", nil, &out); err != nil {
		return nil, err
	}
	if out == nil {
		out = map[string]ProxyState{}
	}
	return out, nil
}

// EnsureProxy creates a proxy if missing (idempotent).
func (c *Client) EnsureProxy(ctx context.Context, name, listen, upstream string) error {
	proxies, err := c.ListProxies(ctx)
	if err != nil {
		return err
	}
	if _, exists := proxies[name]; exists {
		return nil
	}
	return c.do(ctx, http.MethodPost, "/proxies", map[string]any{
		"name":     name,
		"listen":   listen,
		"upstream": upstream,
		"enabled":  true,
	}, nil)
}

// SetEnabled enables or cuts (blackholes) a proxy link completely.
func (c *Client) SetEnabled(ctx context.Context, proxyName string, enabled bool) error {
	return c.do(ctx, http.MethodPost, "/proxies/"+url.PathEscape(proxyName), map[string]any{
		"enabled": enabled,
	}, nil)
}

// UpsertToxic replaces a named toxic on a proxy cleanly (deletes old if present, then adds).
func (c *Client) UpsertToxic(ctx context.Context, proxyName string, t Toxic) error {
	_ = c.RemoveToxic(ctx, proxyName, t.Name)
	return c.do(ctx, http.MethodPost, "/proxies/"+url.PathEscape(proxyName)+"/toxics", t, nil)
}

func (c *Client) RemoveToxic(ctx context.Context, proxyName, toxicName string) error {
	return c.do(ctx, http.MethodDelete, "/proxies/"+url.PathEscape(proxyName)+"/toxics/"+url.PathEscape(toxicName), nil, nil)
}

// ResetAll re-enables every proxy and removes all injected toxics.
func (c *Client) ResetAll(ctx context.Context) error {
	return c.do(ctx, http.MethodPost, "/reset", nil, nil)
}

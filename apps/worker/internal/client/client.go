package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

var ErrStaleEpoch = errors.New("stale attempt_epoch or revoked lease")

// MultiArenaClient speaks outbound HTTPS to one or more Arena nodes (e.g. LAN + Cloud1 + Cloud2),
// automatically preferring the active healthy endpoint and failing over in <1s on outage.
type MultiArenaClient struct {
	endpoints []string
	token     string
	http      *http.Client

	mu        sync.Mutex
	activeIdx int
}

func New(endpoints []string, token string) (*MultiArenaClient, error) {
	var clean []string
	for _, ep := range endpoints {
		trimmed := strings.TrimRight(strings.TrimSpace(ep), "/")
		if trimmed != "" {
			clean = append(clean, trimmed)
		}
	}
	if len(clean) == 0 {
		return nil, errors.New("at least one Arena endpoint URL is required")
	}
	if strings.TrimSpace(token) == "" {
		return nil, errors.New("worker bearer token is required")
	}
	return &MultiArenaClient{
		endpoints: clean,
		token:     strings.TrimSpace(token),
		http: &http.Client{
			Timeout: 30 * time.Second,
		},
	}, nil
}

type RegisterRequest struct {
	Name          string   `json:"name,omitempty"`
	Pool          string   `json:"pool,omitempty"`
	Arch          string   `json:"arch,omitempty"`
	IsolationMode string   `json:"isolationMode,omitempty"`
	CPUScaleMilli int      `json:"cpuScaleMilli,omitempty"`
	Slots         int      `json:"slots,omitempty"`
	WarmProblems  []string `json:"warmProblems,omitempty"`
}

type RegisterResponse struct {
	OK     bool `json:"ok"`
	Worker struct {
		WorkerID      string `json:"workerId"`
		Pool          string `json:"pool"`
		Status        string `json:"status"`
		CPUScaleMilli int    `json:"cpuScaleMilli"`
		LeaseTtlMs    int    `json:"leaseTtlMs"`
	} `json:"worker"`
	Error string `json:"error,omitempty"`
}

type ClaimRequest struct {
	WarmProblems []string `json:"warmProblems,omitempty"`
	WaitMs       int      `json:"waitMs,omitempty"`
}

type ClaimedJob struct {
	JobID            string                 `json:"jobId"`
	Kind             string                 `json:"kind"`
	AttemptEpoch     int                    `json:"attemptEpoch"`
	ContestID        string                 `json:"contestId"`
	SubmissionID     string                 `json:"submissionId"`
	ProblemID        string                 `json:"problemId"`
	Priority         int                    `json:"priority"`
	RequiredPool     string                 `json:"requiredPool"`
	LeaseTtlMs       int                    `json:"leaseTtlMs"`
	HardDeadlineAt   string                 `json:"hardDeadlineAtIso"`
	Payload          map[string]any         `json:"payload"`
	SourceCode       string                 `json:"sourceCode,omitempty"`
	ManifestJSON     map[string]any         `json:"manifestJson,omitempty"`
	QueuedDepth      int                    `json:"queuedDepth"`
}

type ClaimResponse struct {
	OK           bool        `json:"ok"`
	WorkerStatus string      `json:"workerStatus"`
	Job          *ClaimedJob `json:"job"`
	Error        string      `json:"error,omitempty"`
}

type HeartbeatRequest struct {
	JobID         string `json:"jobId"`
	AttemptEpoch  int    `json:"attemptEpoch"`
	Stage         string `json:"stage"`
	ProgressIndex int    `json:"progressIndex"`
	TotalCases    int    `json:"totalCases,omitempty"`
}

type RunCaseResult struct {
	Ordinal        int    `json:"ordinal"`
	Name           string `json:"name"`
	Verdict        string `json:"verdict"`
	CPUMs          int    `json:"cpuMs"`
	WallMs         int    `json:"wallMs,omitempty"`
	MemoryKb       int    `json:"memoryKb,omitempty"`
	CheckerMessage string `json:"checkerMessage,omitempty"`
}

type IdeRunItem struct {
	Stdout    string `json:"stdout"`
	Stderr    string `json:"stderr"`
	ExitCode  int    `json:"exitCode"`
	Ms        int    `json:"ms"`
	Verdict   string `json:"verdict"`
	Truncated bool   `json:"truncated"`
}

type IdeJobResult struct {
	CompileOutput string       `json:"compileOutput"`
	CompileError  bool         `json:"compileError"`
	Runs          []IdeRunItem `json:"runs"`
	Error         string       `json:"error,omitempty"`
}

type PreviewResult struct {
	NewVerdict     string `json:"newVerdict"`
	RunTimeMs      int    `json:"runTimeMs,omitempty"`
	MemoryKb       int    `json:"memoryKb,omitempty"`
	CheckerMessage string `json:"checkerMessage,omitempty"`
}

type ResultRequest struct {
	JobID         string          `json:"jobId"`
	AttemptEpoch  int             `json:"attemptEpoch"`
	Verdict       string          `json:"verdict"`
	RawCPUMs      int             `json:"rawCpuMs,omitempty"`
	MaxMemoryKb   int             `json:"maxMemoryKb,omitempty"`
	ToolchainHash string          `json:"toolchainHash,omitempty"`
	CompileOutput string          `json:"compileOutput,omitempty"`
	Runs          []RunCaseResult `json:"runs,omitempty"`
	InternalError string          `json:"internalError,omitempty"`
	IdeResult     *IdeJobResult   `json:"ideResult,omitempty"`
	PreviewResult *PreviewResult  `json:"previewResult,omitempty"`
}

func (c *MultiArenaClient) Register(ctx context.Context, req RegisterRequest) (*RegisterResponse, error) {
	var out RegisterResponse
	status, err := c.postJSON(ctx, "/api/judge-workers/register", req, &out)
	if err != nil {
		return nil, err
	}
	if status >= 400 || !out.OK {
		return nil, fmt.Errorf("register failed (%d): %s", status, out.Error)
	}
	return &out, nil
}

func (c *MultiArenaClient) Claim(ctx context.Context, req ClaimRequest) (*ClaimResponse, error) {
	var out ClaimResponse
	status, err := c.postJSON(ctx, "/api/judge-workers/claim", req, &out)
	if err != nil {
		return nil, err
	}
	if status >= 400 || !out.OK {
		return nil, fmt.Errorf("claim failed (%d): %s", status, out.Error)
	}
	return &out, nil
}

func (c *MultiArenaClient) Heartbeat(ctx context.Context, req HeartbeatRequest) error {
	var out struct {
		OK    bool   `json:"ok"`
		Stale bool   `json:"stale"`
		Error string `json:"error"`
	}
	status, err := c.postJSON(ctx, "/api/judge-workers/heartbeat", req, &out)
	if err != nil {
		return err
	}
	if status == http.StatusConflict || out.Stale {
		return ErrStaleEpoch
	}
	if status >= 400 || !out.OK {
		return fmt.Errorf("heartbeat failed (%d): %s", status, out.Error)
	}
	return nil
}

func (c *MultiArenaClient) PostResult(ctx context.Context, req ResultRequest) (string, error) {
	var out struct {
		OK     bool   `json:"ok"`
		Stale  bool   `json:"stale"`
		Status string `json:"status"`
		Error  string `json:"error"`
	}
	status, err := c.postJSON(ctx, "/api/judge-workers/result", req, &out)
	if err != nil {
		return "", err
	}
	if status == http.StatusConflict || out.Stale {
		return "", ErrStaleEpoch
	}
	if status >= 400 || !out.OK {
		return "", fmt.Errorf("post result failed (%d): %s", status, out.Error)
	}
	return out.Status, nil
}

// FetchCasBatch downloads missing CAS objects in a single compressed HTTP round-trip.
func (c *MultiArenaClient) FetchCasBatch(ctx context.Context, contestID string, hashes []string) ([]byte, string, error) {
	payload, err := json.Marshal(map[string]any{
		"contestId": contestID,
		"hashes":    hashes,
	})
	if err != nil {
		return nil, "", err
	}
	resp, err := c.doFailover(ctx, http.MethodPost, "/api/cas/fetch-batch", payload, map[string]string{
		"Accept-Encoding": "gzip",
	})
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, "", fmt.Errorf("cas fetch-batch (%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024*1024))
	if err != nil {
		return nil, "", err
	}
	encoding := resp.Header.Get("X-Pxl-Cas-Compression")
	if encoding == "" {
		encoding = resp.Header.Get("X-Cas-Encoding")
	}
	if encoding == "" {
		encoding = resp.Header.Get("Content-Encoding")
	}
	return body, encoding, nil
}

func (c *MultiArenaClient) postJSON(ctx context.Context, path string, reqBody any, dst any) (int, error) {
	raw, err := json.Marshal(reqBody)
	if err != nil {
		return 0, err
	}
	resp, err := c.doFailover(ctx, http.MethodPost, path, raw, nil)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return resp.StatusCode, err
	}
	if len(body) > 0 && dst != nil {
		_ = json.Unmarshal(body, dst)
	}
	return resp.StatusCode, nil
}

func (c *MultiArenaClient) doFailover(ctx context.Context, method, path string, body []byte, extraHeaders map[string]string) (*http.Response, error) {
	c.mu.Lock()
	startIdx := c.activeIdx
	c.mu.Unlock()

	var lastErr error
	n := len(c.endpoints)
	for attempt := 0; attempt < n; attempt++ {
		idx := (startIdx + attempt) % n
		url := c.endpoints[idx] + path

		req, err := http.NewRequestWithContext(ctx, method, url, bytes.NewReader(body))
		if err != nil {
			lastErr = err
			continue
		}
		req.Header.Set("Authorization", "Bearer "+c.token)
		req.Header.Set("Content-Type", "application/json")
		for k, v := range extraHeaders {
			req.Header.Set(k, v)
		}

		resp, err := c.http.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode >= 502 && resp.StatusCode <= 504 && attempt+1 < n {
			_ = resp.Body.Close()
			lastErr = fmt.Errorf("upstream %s returned %d", c.endpoints[idx], resp.StatusCode)
			continue
		}
		if idx != startIdx {
			c.mu.Lock()
			c.activeIdx = idx
			c.mu.Unlock()
		}
		return resp, nil
	}
	if lastErr == nil {
		lastErr = errors.New("all arena endpoints failed")
	}
	return nil, lastErr
}

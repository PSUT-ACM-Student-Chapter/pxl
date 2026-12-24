package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ZombieMode controls what rogue behavior the chaos worker injects against Arena.
type ZombieMode string

const (
	// ZombieModeStalledHeartbeat registers, claims a real job, sends non-advancing heartbeats,
	// waits for Arena's reaper to revoke the lease, and then tries to upload a stale result
	// expecting HTTP 409 Conflict (attempt_epoch fencing).
	ZombieModeStalledHeartbeat ZombieMode = "stalled_heartbeat"
	// ZombieModePoisonPill registers, claims a real job, and goes completely silent (simulating
	// a hard power-off / kernel panic) so Arena's lease reaper must re-queue the job cleanly.
	ZombieModePoisonPill ZombieMode = "poison_pill"
)

// ZombieStatus reports live state and fencing verification metrics for the built-in Rogue Chaos Worker.
type ZombieStatus struct {
	Active              bool       `json:"active"`
	Mode                ZombieMode `json:"mode,omitempty"`
	WorkerID            string     `json:"workerId,omitempty"`
	Registered          bool       `json:"registered"`
	JobsClaimed         int        `json:"jobsClaimed"`
	StaleHeartbeatsSent int        `json:"staleHeartbeatsSent"`
	Fenced409Count      int        `json:"fenced409Count"`
	QuarantinedSeen     bool       `json:"quarantinedSeen"`
	LastMessage         string     `json:"lastMessage,omitempty"`
	UpdatedAt           time.Time  `json:"updatedAt,omitempty"`
}

type zombieController struct {
	opMu   sync.Mutex
	mu     sync.Mutex
	cancel context.CancelFunc
	wg     sync.WaitGroup
	gen    uint64
	status ZombieStatus
}

func (z *zombieController) Snapshot() ZombieStatus {
	z.mu.Lock()
	defer z.mu.Unlock()
	return z.status
}

func (z *zombieController) Stop() {
	z.opMu.Lock()
	defer z.opMu.Unlock()
	z.stopLocked()
}

func (z *zombieController) stopLocked() {
	z.mu.Lock()
	cancel := z.cancel
	z.cancel = nil
	z.gen++
	z.status.Active = false
	z.status.LastMessage = "Stopped"
	z.status.UpdatedAt = time.Now().UTC()
	z.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	z.wg.Wait()
}

func (z *zombieController) updateIfGen(gen uint64, fn func(*ZombieStatus)) {
	z.mu.Lock()
	if z.gen == gen {
		fn(&z.status)
		z.status.UpdatedAt = time.Now().UTC()
	}
	z.mu.Unlock()
}

// Start launches a real Rogue Chaos Worker against targetURL using workerToken.
func (z *zombieController) Start(parent context.Context, targetURL, workerToken string, mode ZombieMode) error {
	if strings.TrimSpace(workerToken) == "" {
		return fmt.Errorf("no worker token configured in manifest for rogue zombie worker")
	}
	if mode != ZombieModeStalledHeartbeat && mode != ZombieModePoisonPill {
		mode = ZombieModeStalledHeartbeat
	}

	z.opMu.Lock()
	defer z.opMu.Unlock()
	z.stopLocked()

	ctx, cancel := context.WithCancel(parent)
	z.mu.Lock()
	z.gen++
	gen := z.gen
	z.cancel = cancel
	z.status = ZombieStatus{
		Active:      true,
		Mode:        mode,
		LastMessage: "Registering rogue chaos worker...",
		UpdatedAt:   time.Now().UTC(),
	}
	z.wg.Add(1)
	z.mu.Unlock()

	go z.runLoop(ctx, gen, strings.TrimRight(targetURL, "/"), strings.TrimSpace(workerToken), mode)
	return nil
}

func (z *zombieController) runLoop(ctx context.Context, gen uint64, targetURL, token string, mode ZombieMode) {
	httpClient := &http.Client{
		Timeout: 15 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	defer func() {
		httpClient.CloseIdleConnections()
		z.updateIfGen(gen, func(s *ZombieStatus) {
			s.Active = false
		})
		z.wg.Done()
	}()

	doJSON := func(path string, payload any) (int, []byte, error) {
		raw, err := json.Marshal(payload)
		if err != nil {
			return 0, nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL+path, bytes.NewReader(raw))
		if err != nil {
			return 0, nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := httpClient.Do(req)
		if err != nil {
			return 0, nil, err
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
		return resp.StatusCode, body, nil
	}

	// Official pool requires linux_isolate registration metadata so Arena admits the worker
	// before we inject stalled-heartbeat or silent-crash faults.
	regPayload := map[string]any{
		"name":          fmt.Sprintf("icpc-lab-zombie-%s", mode),
		"pool":          "official",
		"arch":          "x86_64",
		"isolationMode": "linux_isolate",
		"cpuScaleMilli": 1000,
		"slots":         1,
	}
	code, body, err := doJSON("/api/judge-workers/register", regPayload)
	if err != nil {
		z.updateIfGen(gen, func(s *ZombieStatus) {
			s.LastMessage = fmt.Sprintf("Register failed: %v", err)
		})
		return
	}
	if code < 200 || code >= 300 {
		z.updateIfGen(gen, func(s *ZombieStatus) {
			s.LastMessage = fmt.Sprintf("Register rejected (HTTP %d): %s", code, strings.TrimSpace(string(body)))
		})
		return
	}

	var regResp struct {
		OK     bool `json:"ok"`
		Worker struct {
			WorkerID string `json:"workerId"`
			Status   string `json:"status"`
		} `json:"worker"`
	}
	_ = json.Unmarshal(body, &regResp)
	z.updateIfGen(gen, func(s *ZombieStatus) {
		s.Registered = true
		s.WorkerID = regResp.Worker.WorkerID
		s.LastMessage = fmt.Sprintf("Registered (%s) — waiting to claim a job", regResp.Worker.WorkerID)
	})

	for ctx.Err() == nil {
		code, body, err := doJSON("/api/judge-workers/claim", map[string]any{
			"waitMs":  4000,
			"maxJobs": 1,
		})
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			z.updateIfGen(gen, func(s *ZombieStatus) {
				s.LastMessage = fmt.Sprintf("Claim error: %v", err)
			})
			select {
			case <-ctx.Done():
				return
			case <-time.After(2 * time.Second):
			}
			continue
		}

		var claimResp struct {
			OK           bool   `json:"ok"`
			WorkerStatus string `json:"workerStatus"`
			Job          *struct {
				JobID        string `json:"jobId"`
				AttemptEpoch int    `json:"attemptEpoch"`
				LeaseTtlMs   int    `json:"leaseTtlMs"`
			} `json:"job"`
		}
		_ = json.Unmarshal(body, &claimResp)

		if claimResp.WorkerStatus == "quarantined" || code == http.StatusForbidden {
			z.updateIfGen(gen, func(s *ZombieStatus) {
				s.QuarantinedSeen = true
				s.LastMessage = "Arena quarantined rogue zombie worker (fencing active!)"
			})
			select {
			case <-ctx.Done():
				return
			case <-time.After(5 * time.Second):
			}
			continue
		}

		if claimResp.Job == nil {
			continue
		}

		job := claimResp.Job
		leaseWait := time.Duration(job.LeaseTtlMs) * time.Millisecond
		if leaseWait <= 0 || leaseWait > 45*time.Second {
			leaseWait = 18 * time.Second
		}

		z.updateIfGen(gen, func(s *ZombieStatus) {
			s.JobsClaimed++
			s.LastMessage = fmt.Sprintf("Hijacked job %s (epoch %d) — executing %s fault", job.JobID, job.AttemptEpoch, mode)
		})

		if mode == ZombieModePoisonPill {
			select {
			case <-ctx.Done():
				return
			case <-time.After(leaseWait + 6*time.Second):
			}
		} else {
			deadline := time.Now().Add(leaseWait + 8*time.Second)
			for time.Now().Before(deadline) && ctx.Err() == nil {
				hbCode, _, _ := doJSON("/api/judge-workers/heartbeat", map[string]any{
					"jobId":         job.JobID,
					"attemptEpoch":  job.AttemptEpoch,
					"stage":         "running",
					"progressIndex": 0,
					"totalCases":    10,
				})
				z.updateIfGen(gen, func(s *ZombieStatus) {
					s.StaleHeartbeatsSent++
					if hbCode == http.StatusConflict {
						s.Fenced409Count++
						s.LastMessage = fmt.Sprintf("Heartbeat fenced with 409 Conflict for job %s!", job.JobID)
					}
				})
				if hbCode == http.StatusConflict {
					break
				}
				select {
				case <-ctx.Done():
					return
				case <-time.After(3 * time.Second):
				}
			}
		}

		if ctx.Err() != nil {
			return
		}

		resCode, _, _ := doJSON("/api/judge-workers/result", map[string]any{
			"jobId":        job.JobID,
			"attemptEpoch": job.AttemptEpoch,
			"verdict":      "WA",
			"rawCpuMs":     10,
			"maxMemoryKb":  1024,
		})
		z.updateIfGen(gen, func(s *ZombieStatus) {
			if resCode == http.StatusConflict {
				s.Fenced409Count++
				s.LastMessage = fmt.Sprintf("PASS: Stale result for job %s rejected with HTTP 409 Conflict", job.JobID)
			} else {
				s.LastMessage = fmt.Sprintf("Result upload for job %s returned HTTP %d", job.JobID, resCode)
			}
		})

		select {
		case <-ctx.Done():
			return
		case <-time.After(3 * time.Second):
		}
	}
}

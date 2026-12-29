package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/tools/icpc-lab/internal/safety"
)

// ArenaControlStatus reflects the most recent mode/scaling toggle response from a staging Arena.
type ArenaControlStatus struct {
	ContestDayMode *bool     `json:"contestDayMode,omitempty"`
	ScalingPreset  string    `json:"scalingPreset,omitempty"`
	ProtectionMode *bool     `json:"protectionMode,omitempty"`
	LastAction     string    `json:"lastAction,omitempty"`
	LastMessage    string    `json:"lastMessage,omitempty"`
	UpdatedAt      time.Time `json:"updatedAt,omitempty"`
}

// TelemetryBridgeStatus tracks delivery health for live telemetry pushes to Arena.
type TelemetryBridgeStatus struct {
	Configured   bool      `json:"configured"`
	LastOK       bool      `json:"lastOk"`
	LastStatus   int       `json:"lastStatus,omitempty"`
	LastError    string    `json:"lastError,omitempty"`
	LastSentAt   time.Time `json:"lastSentAt,omitempty"`
	SuccessCount int64     `json:"successCount"`
	ErrorCount   int64     `json:"errorCount"`
}

// ConfigureTelemetryBridge overrides the manifest's telemetry bridge URL and/or bearer run token.
func (e *Engine) ConfigureTelemetryBridge(reportURL, runToken string) error {
	trimmedURL := strings.TrimSpace(reportURL)
	trimmedTok := strings.TrimSpace(runToken)
	if trimmedURL != "" {
		cleanURL, err := safety.ValidateTargetURL(trimmedURL, "report")
		if err != nil {
			return err
		}
		trimmedURL = cleanURL
	}
	e.mu.Lock()
	if trimmedURL != "" {
		e.telemetryURLOverride = trimmedURL
	}
	if trimmedTok != "" {
		e.telemetryTokenOverride = trimmedTok
	}
	if trimmedURL == "" && trimmedTok == "" {
		e.telemetryURLOverride = ""
		e.telemetryTokenOverride = ""
	}
	e.mu.Unlock()
	if trimmedURL != "" {
		e.addEvent("info", fmt.Sprintf("Telemetry bridge enabled -> %s", trimmedURL))
	} else if trimmedTok != "" {
		e.addEvent("info", "Telemetry bridge run token override configured")
	}
	return nil
}

func (e *Engine) resolveTelemetryTargetLocked() (string, string) {
	urlStr := e.telemetryURLOverride
	tok := e.telemetryTokenOverride
	if e.manifest != nil {
		if urlStr == "" {
			urlStr = e.manifest.ReportURL
		}
		if tok == "" {
			tok = e.manifest.RunToken
		}
	}
	return urlStr, tok
}

// telemetryPayload is the unified JSON schema sent to Arena's POST /api/icpc/[slug]/loadtest/telemetry.
type telemetryPayload struct {
	Source           string                 `json:"source"`
	Running          bool                   `json:"running"`
	Final            bool                   `json:"final"`
	ActiveScenario   string                 `json:"activeScenario,omitempty"`
	SentAt           string                 `json:"sentAt"`
	Teams            int                    `json:"teams"`
	LoggedInTeams    int64                  `json:"loggedInTeams"`
	SSEConnected     int64                  `json:"sseConnected"`
	SSEDrops         int64                  `json:"sseDrops"`
	CacheHitRatioPct float64                `json:"cacheHitRatioPct"`
	TotalRequests    int64                  `json:"totalRequests"`
	TotalErrors      int64                  `json:"totalErrors"`
	SubsPerMinTarget int                    `json:"subsPerMinTarget"`
	SubsPerMinActual float64                `json:"subsPerMinActual"`
	SubmittedOK      int64                  `json:"submittedOk"`
	PendingCount     int                    `json:"pendingCount"`
	SubmitP95Ms      int64                  `json:"submitP95Ms"`
	VerdictP95Ms     int64                  `json:"verdictP95Ms"`
	VerdictP99Ms     int64                  `json:"verdictP99Ms"`
	StateP95Ms       int64                  `json:"stateP95Ms"`
	ScoreboardP95Ms  int64                  `json:"scoreboardP95Ms"`
	PdfRequests      int64                  `json:"pdfRequests"`
	PdfErrors        int64                  `json:"pdfErrors"`
	IdeOK            int64                  `json:"ideOk"`
	IdeShed503       int64                  `json:"ideShed503"`
	ErrorRatePct     float64                `json:"errorRatePct"`
	VerdictAccuracy  *float64               `json:"verdictAccuracyPct,omitempty"`
	Endpoints        map[string]endpointRep `json:"endpoints,omitempty"`
}

type endpointRep struct {
	Count     int64   `json:"count"`
	OK2xx     int64   `json:"ok2xx"`
	NotMod304 int64   `json:"notMod304"`
	Errors    int64   `json:"errors"`
	P50Ms     float64 `json:"p50Ms"`
	P95Ms     float64 `json:"p95Ms"`
	P99Ms     float64 `json:"p99Ms"`
}

// pushTelemetryAsync dispatches one non-blocking telemetry push if none is already in flight,
// preventing a slow staging bridge from stalling the 2s healthSamplerLoop.
func (e *Engine) pushTelemetryAsync(ctx context.Context) {
	if !e.telemetryInFlight.CompareAndSwap(false, true) {
		return
	}
	e.bgWg.Add(1)
	go func() {
		defer e.bgWg.Done()
		defer e.telemetryInFlight.Store(false)
		e.PushTelemetryNow(ctx, false)
	}()
}

// PushTelemetryNow sends one live or final telemetry snapshot to the configured Arena bridge URL.
func (e *Engine) PushTelemetryNow(ctx context.Context, final bool) {
	e.mu.RLock()
	reportURL, runToken := e.resolveTelemetryTargetLocked()
	stCount, st304, stErr := e.statePollCount, e.statePoll304, e.statePollErr
	bdCount, bd304, bdErr := e.boardPollCount, e.boardPoll304, e.boardPollErr
	clCount, cl304, clErr := e.clarsPollCount, e.clarsPoll304, e.clarsPollErr
	e.mu.RUnlock()
	if reportURL == "" || runToken == "" {
		return
	}

	snap := e.Snapshot()
	var actualSubs float64
	if len(snap.Series) > 0 {
		actualSubs = snap.Series[len(snap.Series)-1].SubsPerMinActual
	}
	var accPtr *float64
	if snap.Stats.VerdictsReceived > 0 {
		v := float64(snap.Stats.VerdictsMatched) * 100.0 / float64(snap.Stats.VerdictsReceived)
		accPtr = &v
	}

	totalReqs := snap.Stats.SubmitAttempts + snap.Stats.PollRequests + snap.Stats.PdfRequests +
		snap.Stats.IdeOK + snap.Stats.IdeShed503 + snap.Stats.IdeRateLimited429 + snap.Stats.IdeErrors
	totalErrs := snap.Stats.SubmitServerErrors + snap.Stats.SubmitNetworkErrors +
		snap.Stats.PollErrors + snap.Stats.PdfErrors + snap.Stats.IdeErrors

	endpoints := map[string]endpointRep{
		"submit": {
			Count:  snap.Stats.SubmitAttempts,
			OK2xx:  snap.Stats.SubmittedOK,
			Errors: snap.Stats.SubmitServerErrors + snap.Stats.SubmitNetworkErrors,
			P50Ms:  float64(snap.Stats.SubmitP50Ms),
			P95Ms:  float64(snap.Stats.SubmitP95Ms),
			P99Ms:  float64(snap.Stats.SubmitP99Ms),
		},
	}
	if stCount > 0 {
		endpoints["state"] = endpointRep{
			Count:     stCount,
			OK2xx:     max(0, stCount-st304-stErr),
			NotMod304: st304,
			Errors:    stErr,
			P95Ms:     float64(snap.Stats.StateP95Ms),
		}
	}
	if bdCount > 0 {
		endpoints["scoreboard"] = endpointRep{
			Count:     bdCount,
			OK2xx:     max(0, bdCount-bd304-bdErr),
			NotMod304: bd304,
			Errors:    bdErr,
			P95Ms:     float64(snap.Stats.ScoreboardP95Ms),
		}
	}
	if clCount > 0 {
		endpoints["clarifications"] = endpointRep{
			Count:     clCount,
			OK2xx:     max(0, clCount-cl304-clErr),
			NotMod304: cl304,
			Errors:    clErr,
		}
	}
	if snap.Stats.PdfRequests > 0 {
		endpoints["pdf"] = endpointRep{
			Count:  snap.Stats.PdfRequests,
			OK2xx:  max(0, snap.Stats.PdfRequests-snap.Stats.PdfErrors),
			Errors: snap.Stats.PdfErrors,
		}
	}

	reportedHit := snap.Stats.LowChurnCacheHitPct
	if snap.Stats.LowChurnPollCond == 0 {
		reportedHit = snap.Stats.CacheHitRatioPct
	}

	payload := telemetryPayload{
		Source:           "icpc-lab",
		Running:          snap.Running && !final,
		Final:            final,
		ActiveScenario:   snap.ActiveScenario,
		SentAt:           time.Now().UTC().Format(time.RFC3339),
		Teams:            max(snap.ManifestSummary.TeamCount, snap.Config.SpectatorCount),
		LoggedInTeams:    int64(snap.ManifestSummary.TeamCount),
		SSEConnected:     int64(snap.Stats.SSEConnected),
		SSEDrops:         snap.Stats.SSEEvicted + snap.Stats.SSEReconnects,
		CacheHitRatioPct: reportedHit,
		TotalRequests:    totalReqs,
		TotalErrors:      totalErrs,
		SubsPerMinTarget: snap.Config.SubsPerMin,
		SubsPerMinActual: actualSubs,
		SubmittedOK:      snap.Stats.SubmittedOK,
		PendingCount:     snap.Stats.PendingCount,
		SubmitP95Ms:      snap.Stats.SubmitP95Ms,
		VerdictP95Ms:     snap.Stats.VerdictP95Ms,
		VerdictP99Ms:     snap.Stats.VerdictP99Ms,
		StateP95Ms:       snap.Stats.StateP95Ms,
		ScoreboardP95Ms:  snap.Stats.ScoreboardP95Ms,
		PdfRequests:      snap.Stats.PdfRequests,
		PdfErrors:        snap.Stats.PdfErrors,
		IdeOK:            snap.Stats.IdeOK,
		IdeShed503:       snap.Stats.IdeShed503,
		ErrorRatePct:     snap.Stats.ErrorRatePct,
		VerdictAccuracy:  accPtr,
		Endpoints:        endpoints,
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	tctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(tctx, http.MethodPost, reportURL, bytes.NewReader(raw))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+runToken)
	resp, err := e.httpClient.Do(req)
	if err != nil {
		e.recordTelemetryBridgeOutcome(false, 0, capText(err.Error(), 160))
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		e.recordTelemetryBridgeOutcome(true, resp.StatusCode, "")
	} else {
		e.recordTelemetryBridgeOutcome(false, resp.StatusCode, fmt.Sprintf("HTTP %d", resp.StatusCode))
	}
}

func (e *Engine) recordTelemetryBridgeOutcome(ok bool, status int, errMsg string) {
	e.mu.Lock()
	wasErr := e.telemetryBridge.ErrorCount > 0 && !e.telemetryBridge.LastOK
	e.telemetryBridge.Configured = true
	e.telemetryBridge.LastOK = ok
	e.telemetryBridge.LastStatus = status
	e.telemetryBridge.LastError = errMsg
	e.telemetryBridge.LastSentAt = time.Now().UTC()
	if ok {
		e.telemetryBridge.SuccessCount++
	} else {
		e.telemetryBridge.ErrorCount++
	}
	e.mu.Unlock()

	if !ok && !wasErr {
		e.addEvent("warn", fmt.Sprintf("Telemetry bridge push failed (%s)", errMsg))
	}
}

func capText(s string, maxLen int) string {
	trimmed := strings.TrimSpace(s)
	if len(trimmed) <= maxLen {
		return trimmed
	}
	return trimmed[:maxLen] + "…"
}

// ApplyArenaControl forwards a safe allowlisted staging Arena mode/scaling toggle
// (Contest Day Mode, Scaling Preset, Protection Mode, or Pre-Warm) using Manifest.LabControlToken.
func (e *Engine) ApplyArenaControl(ctx context.Context, action string, value any) (map[string]any, error) {
	switch action {
	case "contest_day_mode", "protection_mode", "prewarm":
		if _, ok := value.(bool); !ok {
			return nil, fmt.Errorf("action %q requires a boolean value", action)
		}
	case "scaling_preset":
		v, ok := value.(string)
		if !ok || (v != "standard" && v != "large") {
			return nil, fmt.Errorf("action %q requires value \"standard\" or \"large\"", action)
		}
	default:
		return nil, fmt.Errorf("unsupported arena control action %q", action)
	}

	e.mu.RLock()
	m := e.manifest
	e.mu.RUnlock()
	if m == nil {
		return nil, fmt.Errorf("no manifest loaded")
	}
	if strings.TrimSpace(m.LabControlToken) == "" {
		return nil, fmt.Errorf("manifest does not include a staging labControlToken — download a fresh manifest from Staging Load-Test Studio")
	}
	cleanTarget, err := safety.ValidateTargetURL(m.TargetURL, "target")
	if err != nil {
		return nil, err
	}

	body, err := json.Marshal(map[string]any{
		"action": action,
		"value":  value,
	})
	if err != nil {
		return nil, err
	}

	endpoint := fmt.Sprintf("%s/api/icpc/%s/loadtest/control", cleanTarget, url.PathEscape(m.ContestSlug))
	tctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(tctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+m.LabControlToken)

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("arena control request failed: %w", err)
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	var parsed map[string]any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		if resp.StatusCode >= 400 {
			return nil, fmt.Errorf("arena control returned HTTP %d", resp.StatusCode)
		}
		parsed = map[string]any{"ok": true}
	}
	if resp.StatusCode >= 400 || parsed["ok"] == false {
		msg, _ := parsed["error"].(string)
		if msg == "" {
			msg = fmt.Sprintf("arena control rejected (HTTP %d)", resp.StatusCode)
		}
		return nil, fmt.Errorf("%s", capText(msg, 240))
	}

	msg, _ := parsed["message"].(string)
	if msg == "" {
		msg = fmt.Sprintf("Applied Arena control: %s", action)
	}
	msg = capText(msg, 240)

	out := map[string]any{
		"ok":      true,
		"action":  action,
		"message": msg,
	}

	e.mu.Lock()
	if e.arenaControl == nil {
		e.arenaControl = &ArenaControlStatus{}
	}
	if v, ok := parsed["contestDayMode"].(bool); ok {
		e.arenaControl.ContestDayMode = &v
		out["contestDayMode"] = v
	}
	if v, ok := parsed["scalingPreset"].(string); ok && (v == "standard" || v == "large" || v == "custom") {
		e.arenaControl.ScalingPreset = v
		out["scalingPreset"] = v
	}
	if v, ok := parsed["protectionMode"].(bool); ok {
		e.arenaControl.ProtectionMode = &v
		out["protectionMode"] = v
	}
	e.arenaControl.LastAction = action
	e.arenaControl.LastMessage = msg
	e.arenaControl.UpdatedAt = time.Now().UTC()
	e.mu.Unlock()

	e.addEvent("success", msg)
	return out, nil
}

// etagPollerLoop simulates realistic contestant ETag polling (/state, /scoreboard, /clarifications)
// when cfg.PollIntervalSec > 0, keeping concurrency bounded so local CPU/RAM stays low.
func (e *Engine) etagPollerLoop(ctx context.Context) {
	defer e.runWg.Done()

	type teamEtags struct {
		state string
		board string
		clars string
	}
	etagMap := make(map[string]*teamEtags)
	var etagMu sync.Mutex

	// Poll at a smooth cadence based on SpectatorCount / PollIntervalSec, capped to protect local host.
	sem := make(chan struct{}, 24)
	var tickWg sync.WaitGroup
	defer tickWg.Wait()

	for {
		e.mu.RLock()
		pollSec := e.cfg.PollIntervalSec
		specCount := e.cfg.SpectatorCount
		m := e.manifest
		e.mu.RUnlock()

		if pollSec <= 0 || m == nil || len(m.Teams) == 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(500 * time.Millisecond):
				continue
			}
		}

		activeTeams := specCount
		if activeTeams <= 0 {
			activeTeams = len(m.Teams)
		}
		if activeTeams > len(m.Teams) {
			activeTeams = len(m.Teams)
		}
		if activeTeams > 300 {
			activeTeams = 300
		}

		// Spread one full sweep across activeTeams over pollSec seconds.
		step := time.Duration(pollSec) * time.Second / time.Duration(max(1, activeTeams))
		if step < 15*time.Millisecond {
			step = 15 * time.Millisecond
		}

		select {
		case <-ctx.Done():
			return
		case <-time.After(step):
		}

		// Strictly index within activeTeams so etagMap never exceeds 300 entries and cadence matches pollSec.
		team := m.Teams[int(e.pollCursor.Add(1)-1)%activeTeams]
		select {
		case sem <- struct{}{}:
			tickWg.Add(1)
			go func(t TeamRef, manifest *Manifest) {
				defer tickWg.Done()
				defer func() { <-sem }()

				etagMu.Lock()
				et, ok := etagMap[t.TeamID]
				if !ok {
					et = &teamEtags{}
					etagMap[t.TeamID] = et
				}
				curState, curBoard, curClars := et.state, et.board, et.clars
				etagMu.Unlock()

				slugEsc := url.PathEscape(manifest.ContestSlug)
				newState := e.pollOneEndpoint(ctx, manifest.TargetURL, "/api/icpc/"+slugEsc+"/state", t.BearerToken, curState, "state", true)
				newBoard := e.pollOneEndpoint(ctx, manifest.TargetURL, "/api/icpc/"+slugEsc+"/scoreboard", t.BearerToken, curBoard, "scoreboard", true)
				newClars := e.pollOneEndpoint(ctx, manifest.TargetURL, "/api/icpc/"+slugEsc+"/clarifications", t.BearerToken, curClars, "clarifications", true)

				etagMu.Lock()
				if newState != "" {
					et.state = newState
				}
				if newBoard != "" {
					et.board = newBoard
				}
				if newClars != "" {
					et.clars = newClars
				}
				etagMu.Unlock()
			}(team, m)
		default:
		}
	}
}

func (e *Engine) pollOneEndpoint(ctx context.Context, baseURL, relPath, bearer, prevETag, kind string, recordMetrics bool) string {
	tctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(tctx, http.MethodGet, baseURL+relPath, nil)
	if err != nil {
		return ""
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	isConditional := prevETag != ""
	if isConditional {
		req.Header.Set("If-None-Match", prevETag)
	}

	t0 := time.Now()
	resp, err := e.httpClient.Do(req)
	ms := time.Since(t0).Milliseconds()
	if err != nil {
		if ctx.Err() == nil && recordMetrics {
			e.recordPollMetric(kind, isConditional, false, true, ms)
		}
		return ""
	}
	defer resp.Body.Close()

	nextETag := strings.TrimSpace(resp.Header.Get("ETag"))
	// Discover problemset/statement PDF URL once from /state 200 OK if not already known.
	if kind == "state" && resp.StatusCode == http.StatusOK {
		e.mu.RLock()
		needPDF := e.discoveredPdfURL == "" && (e.manifest == nil || e.manifest.PdfURL == "")
		e.mu.RUnlock()
		if needPDF {
			raw, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
			var st struct {
				Contest struct {
					ProblemsetPdfURL string `json:"problemsetPdfUrl"`
				} `json:"contest"`
				Problems []struct {
					StatementPdfURL string `json:"statementPdfUrl"`
				} `json:"problems"`
			}
			if json.Unmarshal(raw, &st) == nil {
				cand := strings.TrimSpace(st.Contest.ProblemsetPdfURL)
				if cand == "" && len(st.Problems) > 0 {
					cand = strings.TrimSpace(st.Problems[0].StatementPdfURL)
				}
				if IsSafeRelativeICPCPath(cand) {
					e.mu.Lock()
					if e.discoveredPdfURL == "" {
						e.discoveredPdfURL = cand
					}
					e.mu.Unlock()
				}
			}
		} else {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 512*1024))
		}
	} else {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 512*1024))
	}

	if recordMetrics {
		e.recordPollMetric(kind, isConditional, resp.StatusCode == http.StatusNotModified, resp.StatusCode >= 400, ms)
	}
	return nextETag
}

func (e *Engine) recordPollMetric(kind string, isConditional, is304, isErr bool, ms int64) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.pollRequests++
	if isConditional && !isErr {
		e.pollConditional++
		if kind == "state" || kind == "clarifications" {
			e.lowChurnPollCond++
		}
	}
	if is304 {
		e.poll304++
		if kind == "state" || kind == "clarifications" {
			e.lowChurnPoll304++
		}
	} else if isErr {
		e.pollErrors++
	}
	switch kind {
	case "state":
		e.statePollCount++
		if is304 {
			e.statePoll304++
		} else if isErr {
			e.statePollErr++
		}
		if !isErr {
			e.stateLat.add(ms)
		}
	case "scoreboard":
		e.boardPollCount++
		if is304 {
			e.boardPoll304++
		} else if isErr {
			e.boardPollErr++
		}
		if !isErr {
			e.scoreboardLat.add(ms)
		}
	case "clarifications":
		e.clarsPollCount++
		if is304 {
			e.clarsPoll304++
		} else if isErr {
			e.clarsPollErr++
		}
	}
}

// firePDFKickoff triggers one bounded kickoff wave of statement/problemset PDF downloads across teams.
func (e *Engine) firePDFKickoff(ctx context.Context) {
	e.mu.RLock()
	m := e.manifest
	pdfPath := e.discoveredPdfURL
	if pdfPath == "" && m != nil {
		pdfPath = m.PdfURL
	}
	specCount := e.cfg.SpectatorCount
	e.mu.RUnlock()

	if m == nil || len(m.Teams) == 0 {
		return
	}

	// If PDF path wasn't in manifest, probe /state once with team[0] without polluting poll invariants.
	if pdfPath == "" {
		slugEsc := url.PathEscape(m.ContestSlug)
		_ = e.pollOneEndpoint(ctx, m.TargetURL, "/api/icpc/"+slugEsc+"/state", m.Teams[0].BearerToken, "", "state", false)
		e.mu.RLock()
		pdfPath = e.discoveredPdfURL
		e.mu.RUnlock()
	}
	if !IsSafeRelativeICPCPath(pdfPath) {
		return
	}

	wave := len(m.Teams)
	if specCount > wave {
		wave = specCount
	}
	if wave > 300 {
		wave = 300
	}

	isPublicSignedCDN := strings.Contains(pdfPath, "/statement-asset/") || strings.Contains(pdfPath, "/problemset-pdf/")
	sem := make(chan struct{}, 16)
	var wg sync.WaitGroup
	for i := 0; i < wave; i++ {
		if ctx.Err() != nil {
			break
		}
		team := m.Teams[i%len(m.Teams)]
		sem <- struct{}{}
		wg.Add(1)
		go func(t TeamRef) {
			defer wg.Done()
			defer func() { <-sem }()
			tctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			req, err := http.NewRequestWithContext(tctx, http.MethodGet, m.TargetURL+pdfPath, nil)
			if err != nil {
				return
			}
			// Omit Authorization on signed CDN URLs so Cloudflare Edge serves HITs instead of BYPASS.
			if !isPublicSignedCDN && t.BearerToken != "" {
				req.Header.Set("Authorization", "Bearer "+t.BearerToken)
			}
			resp, err := e.httpClient.Do(req)
			if err != nil {
				if ctx.Err() == nil {
					e.mu.Lock()
					e.pdfRequests++
					e.pdfErrors++
					e.mu.Unlock()
				}
				return
			}
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4*1024*1024))
			_ = resp.Body.Close()
			e.mu.Lock()
			e.pdfRequests++
			if resp.StatusCode >= 400 {
				e.pdfErrors++
			}
			e.mu.Unlock()
		}(team)
	}
	wg.Wait()
}

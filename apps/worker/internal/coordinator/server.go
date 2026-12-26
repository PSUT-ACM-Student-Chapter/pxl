package coordinator

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const maxRequestBodyBytes = 64 * 1024

type refillCursor struct {
	priority int
	id       string
}

// Server exposes the authenticated HTTP/1.1 + HTTP/2 coordinator API and drives
// paginated sliding-window recovery refills from Arena's Postgres durable backlog.
type Server struct {
	broker     *Broker
	secret     string
	arenaURL   string
	httpClient *http.Client
	mux        *http.ServeMux

	refillMu sync.Mutex
	cursor   *refillCursor
}

func NewServer(broker *Broker, secret, arenaURL string) *Server {
	validatedArena, err := ValidateArenaURL(arenaURL)
	if err != nil {
		log.Printf("[coordinator] ignoring invalid arena URL: %v", err)
		validatedArena = ""
	}
	s := &Server{
		broker:   broker,
		secret:   strings.TrimSpace(secret),
		arenaURL: validatedArena,
		httpClient: &http.Client{
			Timeout: 8 * time.Second,
			// Never forward Authorization: Bearer <secret> across 3xx redirects.
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		mux: http.NewServeMux(),
	}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	s.mux.ServeHTTP(w, r)
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealth)
	s.mux.HandleFunc("POST /v1/enqueue", s.requireAuth(s.handleEnqueue))
	s.mux.HandleFunc("POST /v1/claim", s.requireAuth(s.handleClaim))
	s.mux.HandleFunc("POST /v1/heartbeat", s.requireAuth(s.handleHeartbeat))
	s.mux.HandleFunc("POST /v1/ack", s.requireAuth(s.handleAck))
	s.mux.HandleFunc("POST /v1/nack", s.requireAuth(s.handleNack))
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.secret == "" {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "coordinator secret not configured"})
			return
		}
		tok := extractBearer(r)
		if len(tok) != len(s.secret) || subtle.ConstantTimeCompare([]byte(tok), []byte(s.secret)) != 1 {
			writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "invalid coordinator secret"})
			return
		}
		next(w, r)
	}
}

func extractBearer(r *http.Request) string {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	return strings.TrimSpace(r.Header.Get("X-Pxl-Coordinator-Secret"))
}

func decodeBoundedJSON(r *http.Request, dst any) error {
	limited := io.LimitReader(r.Body, maxRequestBodyBytes+1)
	raw, err := io.ReadAll(limited)
	if err != nil {
		return err
	}
	if len(raw) > maxRequestBodyBytes {
		return fmt.Errorf("request body exceeds %d bytes", maxRequestBodyBytes)
	}
	if len(raw) == 0 {
		return errors.New("empty JSON body")
	}
	return json.Unmarshal(raw, dst)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":    true,
		"stats": s.broker.Stats(),
	})
}

func (s *Server) handleEnqueue(w http.ResponseWriter, r *http.Request) {
	var t Ticket
	if err := decodeBoundedJSON(r, &t); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	added, err := s.broker.Enqueue(t, false)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrQueueFull) {
			status = http.StatusTooManyRequests
		}
		writeJSON(w, status, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "enqueued": added})
}

func (s *Server) handleClaim(w http.ResponseWriter, r *http.Request) {
	var req ClaimRequest
	if err := decodeBoundedJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	claimed, err := s.broker.Claim(r.Context(), req)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "tickets": []ClaimedTicket{}})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if claimed == nil {
		claimed = []ClaimedTicket{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "tickets": claimed})
}

func (s *Server) handleHeartbeat(w http.ResponseWriter, r *http.Request) {
	var req HeartbeatRequest
	if err := decodeBoundedJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	exp, err := s.broker.Heartbeat(req)
	if err != nil {
		if errors.Is(err, ErrStaleEpoch) {
			writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "stale": true, "error": err.Error()})
			return
		}
		status := http.StatusBadRequest
		if errors.Is(err, ErrQueueFull) {
			status = http.StatusTooManyRequests
		}
		writeJSON(w, status, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "leaseExpiresAtMs": exp.UnixMilli()})
}

func (s *Server) handleAck(w http.ResponseWriter, r *http.Request) {
	var req AckRequest
	if err := decodeBoundedJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	removed := s.broker.Ack(req)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": removed})
}

func (s *Server) handleNack(w http.ResponseWriter, r *http.Request) {
	var req NackRequest
	if err := decodeBoundedJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	requeued, poison, err := s.broker.Nack(req)
	if err != nil {
		if errors.Is(err, ErrStaleEpoch) {
			writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "stale": true, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "requeued": requeued, "poisonPill": poison})
}

// RefillFromArena pulls at most RefillBatchSize (default 500) tiny pending job metadata rows
// per keyset-paginated page from Arena's sliding-window recovery endpoint (never SELECT *),
// protecting Postgres on restart while ensuring head-of-line jobs never starve deeper backlog.
func (s *Server) RefillFromArena(ctx context.Context, recovered bool) (int, error) {
	totalLoaded := 0
	defer func() {
		s.broker.MarkRefillComplete(totalLoaded)
	}()

	if s.arenaURL == "" || s.secret == "" {
		return 0, nil
	}
	s.refillMu.Lock()
	defer s.refillMu.Unlock()

	limit := s.broker.cfg.RefillBatchSize
	if limit <= 0 || limit > DefaultRefillBatchSize {
		limit = DefaultRefillBatchSize
	}

	if recovered {
		s.cursor = nil
	}

	// Fetch at most 3 keyset pages per refill trigger when the head window is already loaded in RAM.
	const maxPagesPerRefill = 3
	for page := 0; page < maxPagesPerRefill; page++ {
		tickets, err := s.fetchPendingPage(ctx, limit, recovered, s.cursor)
		if err != nil {
			return totalLoaded, err
		}
		pageLoaded := 0
		queueFull := false
		lastProcessedIdx := -1
		for idx, t := range tickets {
			added, enqErr := s.broker.Enqueue(t, recovered)
			if errors.Is(enqErr, ErrQueueFull) {
				queueFull = true
				break
			}
			lastProcessedIdx = idx
			if enqErr == nil && added {
				pageLoaded++
				totalLoaded++
			}
		}

		if queueFull {
			if lastProcessedIdx >= 0 {
				last := tickets[lastProcessedIdx]
				s.cursor = &refillCursor{priority: last.Priority, id: last.JobID}
			}
			break
		}
		if len(tickets) < limit {
			// Reached the tail of the durable backlog; wrap back to the head for the next refill.
			s.cursor = nil
			break
		}
		last := tickets[len(tickets)-1]
		s.cursor = &refillCursor{
			priority: last.Priority,
			id:       last.JobID,
		}
		if pageLoaded > 0 {
			break
		}
	}

	if totalLoaded > 0 {
		log.Printf("[coordinator] sliding-window refill loaded %d ticket(s) (recovered=%v)", totalLoaded, recovered)
	}
	return totalLoaded, nil
}

func (s *Server) fetchPendingPage(ctx context.Context, limit int, includeRunning bool, cursor *refillCursor) ([]Ticket, error) {
	endpoint, err := url.Parse(s.arenaURL + "/api/judge-workers/coordinator/pending")
	if err != nil {
		return nil, err
	}
	q := endpoint.Query()
	q.Set("limit", fmt.Sprintf("%d", limit))
	if includeRunning {
		q.Set("includeRunning", "1")
	} else {
		q.Set("includeRunning", "0")
	}
	if cursor != nil && cursor.id != "" {
		q.Set("afterPriority", fmt.Sprintf("%d", cursor.priority))
		q.Set("afterId", cursor.id)
	}
	endpoint.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.secret)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("arena pending recovery returned HTTP %d", resp.StatusCode)
	}

	var payload struct {
		OK      bool     `json:"ok"`
		Tickets []Ticket `json:"tickets"`
	}
	// Cap recovery response to 2 MiB (500 tickets * ~250 bytes is ~125 KiB).
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&payload); err != nil {
		return nil, err
	}
	return payload.Tickets, nil
}

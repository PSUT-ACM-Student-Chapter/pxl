package peercas

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
)

const (
	MaxHashesPerRequest    = 256
	MaxPeerResponseSize    = cas.MaxObjectBytes + 64 // fits a full 32 MiB object + 36-byte frame header
	MaxPeerRequestSize     = 64 * 1024               // 64 KiB JSON request body ceiling
	MaxConcurrentPeerReqs  = 4                       // caps RAM amplification under simultaneous LAN peers
	PeerDialTimeout        = 500 * time.Millisecond
	PeerHeaderTimeout      = 2 * time.Second
	PeerTransferTimeout    = 12 * time.Second
	PeerCooldown           = 30 * time.Second
	MaxPeersTriedPerOp     = 3
	MaxChunksPerPeer       = 8
)

var gzWriterPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
		return w
	},
}

// TokenRing stores the rotating current/previous HMAC bearer tokens issued by Arena
// so trusted LAN workers authenticate peer-to-peer CAS fetches without static secrets.
type TokenRing struct {
	mu       sync.RWMutex
	current  string
	previous string
}

func (r *TokenRing) Update(current, previous string) {
	c := strings.TrimSpace(current)
	p := strings.TrimSpace(previous)
	if c == "" {
		return
	}
	r.mu.Lock()
	r.current = c
	r.previous = p
	r.mu.Unlock()
}

// Clear wipes all cached tokens immediately (called on worker quarantine or revocation).
func (r *TokenRing) Clear() {
	r.mu.Lock()
	r.current = ""
	r.previous = ""
	r.mu.Unlock()
}

func (r *TokenRing) Current() string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.current
}

func (r *TokenRing) Previous() string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.previous
}

func (r *TokenRing) Verify(candidate string) bool {
	tok := strings.TrimSpace(candidate)
	if tok == "" {
		return false
	}
	r.mu.RLock()
	cur, prev := r.current, r.previous
	r.mu.RUnlock()
	if cur != "" && subtle.ConstantTimeCompare([]byte(tok), []byte(cur)) == 1 {
		return true
	}
	if prev != "" && subtle.ConstantTimeCompare([]byte(tok), []byte(prev)) == 1 {
		return true
	}
	return false
}

// NormalizePeerSite validates an optional LAN site tag (e.g. "psut-lab-a", "room-301").
// Empty, "none", and "off" return ("", nil) to disable LAN P2P peer discovery on VPS/remote workers.
func NormalizePeerSite(raw string) (string, error) {
	clean := strings.ToLower(strings.TrimSpace(raw))
	if clean == "" || clean == "none" || clean == "off" {
		return "", nil
	}
	if len(clean) > 32 {
		return "", fmt.Errorf("peer site %q exceeds 32 characters", clean)
	}
	for i := 0; i < len(clean); i++ {
		c := clean[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
		if i == 0 {
			if !isAlphaNum {
				return "", fmt.Errorf("peer site %q must start with a letter or digit", clean)
			}
			continue
		}
		if !isAlphaNum && c != '.' && c != '_' && c != '-' {
			return "", fmt.Errorf("peer site %q contains invalid character %q", clean, c)
		}
	}
	return clean, nil
}

// ValidatePeerURL strictly restricts peer targets to RFC1918 private LAN, RFC4193 IPv6 ULA,
// or loopback IPs with non-privileged ports (1024..65535) and returns the canonical IP form,
// preventing SSRF toward public hosts, link-local metadata IPs, or self-dedup bypasses.
func ValidatePeerURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 128 {
		return "", errors.New("invalid peer URL length")
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", fmt.Errorf("unsupported peer scheme %q", u.Scheme)
	}
	if u.User != nil {
		return "", errors.New("peer URL must not contain credentials")
	}
	if u.Path != "" && u.Path != "/" {
		return "", errors.New("peer URL must not contain a path")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("peer URL must not contain query or fragment")
	}
	host := u.Hostname()
	ip := net.ParseIP(host)
	if ip == nil || !isPrivateOrLoopbackIP(ip) {
		return "", fmt.Errorf("peer host %q is not a private LAN or loopback IP", host)
	}
	portStr := u.Port()
	if portStr == "" {
		return "", errors.New("peer URL requires an explicit non-privileged port")
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1024 || port > 65535 {
		return "", fmt.Errorf("peer port %q must be between 1024 and 65535", portStr)
	}
	// Canonicalize with ip.String() so IPv4-mapped IPv6 and uppercase hex forms compare identically.
	return fmt.Sprintf("%s://%s", u.Scheme, net.JoinHostPort(ip.String(), strconv.Itoa(port))), nil
}

func isPrivateOrLoopbackIP(ip net.IP) bool {
	if ip == nil || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return false
	}
	if ip4 := ip.To4(); ip4 != nil {
		if ip4[0] == 10 {
			return true
		}
		if ip4[0] == 172 && ip4[1] >= 16 && ip4[1] <= 31 {
			return true
		}
		if ip4[0] == 192 && ip4[1] == 168 {
			return true
		}
		if ip4[0] == 127 {
			return true
		}
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	// RFC 4193 IPv6 Unique Local Address (fc00::/7)
	return len(ip) == net.IPv6len && (ip[0]&0xfe) == 0xfc
}

// Server exposes a worker's local immutable CAS store as a read-only, authenticated LAN peer.
type Server struct {
	store  *cas.Store
	tokens *TokenRing
	sem    chan struct{}

	hits        atomic.Int64
	misses      atomic.Int64
	busyRejects atomic.Int64
	bytesServed atomic.Int64
}

func NewServer(store *cas.Store, tokens *TokenRing) *Server {
	return &Server{
		store:  store,
		tokens: tokens,
		sem:    make(chan struct{}, MaxConcurrentPeerReqs),
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("POST /api/cas/fetch-batch", s.handleFetchBatch)
	return mux
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":          true,
		"mode":        "peercas",
		"hits":        s.hits.Load(),
		"misses":      s.misses.Load(),
		"busyRejects": s.busyRejects.Load(),
		"bytesServed": s.bytesServed.Load(),
	})
}

type countingWriter struct {
	w io.Writer
	n int64
}

func (cw *countingWriter) Write(p []byte) (int, error) {
	n, err := cw.w.Write(p)
	cw.n += int64(n)
	return n, err
}

func (s *Server) handleFetchBatch(w http.ResponseWriter, r *http.Request) {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if !strings.HasPrefix(auth, "Bearer ") || !s.tokens.Verify(strings.TrimPrefix(auth, "Bearer ")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}

	// Non-blocking concurrency cap so LAN peer traffic never OOMs a busy judging host.
	select {
	case s.sem <- struct{}{}:
		defer func() { <-s.sem }()
	default:
		s.busyRejects.Add(1)
		w.Header().Set("Retry-After", "1")
		http.Error(w, "peer busy", http.StatusServiceUnavailable)
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(r.Body, MaxPeerRequestSize+1))
	if err != nil || len(rawBody) > MaxPeerRequestSize {
		http.Error(w, "request too large", http.StatusRequestEntityTooLarge)
		return
	}
	var req struct {
		Hashes []string `json:"hashes"`
	}
	if err := json.Unmarshal(rawBody, &req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	if len(req.Hashes) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if len(req.Hashes) > MaxHashesPerRequest {
		req.Hashes = req.Hashes[:MaxHashesPerRequest]
	}

	// Pre-filter deduplicated valid hashes that exist locally before committing response headers.
	present := make([]string, 0, len(req.Hashes))
	seen := make(map[string]struct{}, len(req.Hashes))
	for _, h := range req.Hashes {
		if !cas.ValidHash(h) {
			continue
		}
		if _, dup := seen[h]; dup {
			continue
		}
		seen[h] = struct{}{}
		if s.store.Has(h) {
			present = append(present, h)
		} else {
			s.misses.Add(1)
		}
	}
	if len(present) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	useGzip := strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip")
	cw := &countingWriter{w: w}
	var out io.Writer = cw
	var zw *gzip.Writer
	headersSent := false

	startStream := func() {
		if headersSent {
			return
		}
		headersSent = true
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "no-store")
		if useGzip {
			w.Header().Set("Content-Encoding", "gzip")
			zw = gzWriterPool.Get().(*gzip.Writer)
			zw.Reset(cw)
			out = zw
		}
		w.WriteHeader(http.StatusOK)
	}

	rawTotal := 0
	var lenBuf [4]byte
	for _, h := range present {
		data, err := s.store.Get(h)
		if err != nil {
			s.misses.Add(1)
			continue
		}
		if len(data) > cas.MaxObjectBytes {
			continue
		}
		frameLen := 36 + len(data)
		if rawTotal > 0 && rawTotal+frameLen > MaxPeerResponseSize {
			// Skip oversized blob if budget still has room for smaller hashes; stop if nearly full.
			if MaxPeerResponseSize-rawTotal < 4096 {
				break
			}
			continue
		}
		hashBytes, err := hex.DecodeString(h)
		if err != nil || len(hashBytes) != 32 {
			continue
		}
		startStream()
		binary.BigEndian.PutUint32(lenBuf[:], uint32(len(data)))
		if _, err := out.Write(hashBytes); err != nil {
			break
		}
		if _, err := out.Write(lenBuf[:]); err != nil {
			break
		}
		if _, err := out.Write(data); err != nil {
			break
		}
		rawTotal += frameLen
		s.hits.Add(1)
	}

	if !headersSent {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if zw != nil {
		_ = zw.Close()
		zw.Reset(io.Discard)
		gzWriterPool.Put(zw)
	}
	s.bytesServed.Add(cw.n)
}

// Pool fetches missing CAS blobs from healthy LAN peers with fast header timeouts, SHA-256 verification,
// hourly rotation token fallback, and automatic circuit-breaking fallback to Arena/cas-proxy.
type Pool struct {
	selfURL string
	tokens  *TokenRing
	http    *http.Client

	mu       sync.Mutex
	peers    []string
	cooldown map[string]time.Time
}

func NewPool(selfURL string, tokens *TokenRing) *Pool {
	cleanSelf := ""
	if v, err := ValidatePeerURL(selfURL); err == nil {
		cleanSelf = v
	}
	dialer := &net.Dialer{Timeout: PeerDialTimeout, KeepAlive: 30 * time.Second}
	return &Pool{
		selfURL: cleanSelf,
		tokens:  tokens,
		http: &http.Client{
			Transport: &http.Transport{
				DialContext:           dialer.DialContext,
				ResponseHeaderTimeout: PeerHeaderTimeout,
				MaxIdleConns:          32,
				MaxIdleConnsPerHost:   4,
				IdleConnTimeout:       30 * time.Second,
			},
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		cooldown: map[string]time.Time{},
	}
}

func (p *Pool) Update(peerURLs []string, currentToken, prevToken string) {
	p.tokens.Update(currentToken, prevToken)

	seen := make(map[string]struct{}, len(peerURLs))
	valid := make([]string, 0, len(peerURLs))
	for _, raw := range peerURLs {
		clean, err := ValidatePeerURL(raw)
		if err != nil || clean == p.selfURL {
			continue
		}
		if _, dup := seen[clean]; dup {
			continue
		}
		seen[clean] = struct{}{}
		valid = append(valid, clean)
	}

	p.mu.Lock()
	p.peers = valid
	for k := range p.cooldown {
		if _, ok := seen[k]; !ok {
			delete(p.cooldown, k)
		}
	}
	p.mu.Unlock()
}

func (p *Pool) healthyPeers() []string {
	now := time.Now()
	p.mu.Lock()
	out := make([]string, 0, len(p.peers))
	for _, peer := range p.peers {
		if until, ok := p.cooldown[peer]; ok && now.Before(until) {
			continue
		}
		out = append(out, peer)
	}
	p.mu.Unlock()

	rand.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	if len(out) > MaxPeersTriedPerOp {
		out = out[:MaxPeersTriedPerOp]
	}
	return out
}

func (p *Pool) markUnhealthy(peer string) {
	p.mu.Lock()
	p.cooldown[peer] = time.Now().Add(PeerCooldown)
	p.mu.Unlock()
}

// FetchMissing pulls missing CAS objects from healthy LAN peers, verifying SHA-256
// of every blob via store.UnpackBatch, and returns (fetchedCount, stillMissingHashes).
func (p *Pool) FetchMissing(ctx context.Context, store *cas.Store, missing []string) (int, []string) {
	if p == nil || store == nil || len(missing) == 0 {
		return 0, missing
	}
	curTok := p.tokens.Current()
	prevTok := p.tokens.Previous()
	if curTok == "" {
		return 0, missing
	}
	peers := p.healthyPeers()
	if len(peers) == 0 {
		return 0, missing
	}

	remaining := append([]string(nil), missing...)
	totalFetched := 0

	for _, peerURL := range peers {
		if len(remaining) == 0 || ctx.Err() != nil {
			break
		}
		activeTok := curTok
		for chunkIdx := 0; chunkIdx < MaxChunksPerPeer && len(remaining) > 0 && ctx.Err() == nil; chunkIdx++ {
			chunk := remaining
			if len(chunk) > MaxHashesPerRequest {
				chunk = chunk[:MaxHashesPerRequest]
			}
			n, status, err := p.fetchFromPeer(ctx, peerURL, activeTok, store, chunk)
			// Handle hourly token-rotation skew smoothly by retrying once with previous-window token on 403.
			if status == http.StatusForbidden && activeTok == curTok && prevTok != "" && prevTok != curTok {
				activeTok = prevTok
				n, status, err = p.fetchFromPeer(ctx, peerURL, activeTok, store, chunk)
			}
			if err != nil {
				if ctx.Err() == nil {
					p.markUnhealthy(peerURL)
				}
				break
			}
			if n == 0 {
				break
			}
			totalFetched += n
			remaining = store.Missing(remaining)
		}
	}
	return totalFetched, remaining
}

func (p *Pool) fetchFromPeer(ctx context.Context, peerURL, token string, store *cas.Store, hashes []string) (int, int, error) {
	reqCtx, cancel := context.WithTimeout(ctx, PeerTransferTimeout)
	defer cancel()

	bodyBytes, err := json.Marshal(map[string]any{"hashes": hashes})
	if err != nil {
		return 0, 0, err
	}
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, peerURL+"/api/cas/fetch-batch", bytes.NewReader(bodyBytes))
	if err != nil {
		return 0, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept-Encoding", "gzip")

	resp, err := p.http.Do(req)
	if err != nil {
		return 0, 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNoContent {
		return 0, resp.StatusCode, nil
	}
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return 0, resp.StatusCode, fmt.Errorf("peer %s returned HTTP %d", peerURL, resp.StatusCode)
	}

	// Allow 64 KiB wire headroom for gzip expansion on incompressible 32 MiB blobs;
	// store.UnpackBatch independently enforces cas.MaxBatchBytes on decompressed bytes.
	const maxPeerWireBytes = MaxPeerResponseSize + 64*1024
	payload, err := io.ReadAll(io.LimitReader(resp.Body, maxPeerWireBytes+1))
	if err != nil {
		return 0, resp.StatusCode, err
	}
	if len(payload) > maxPeerWireBytes {
		return 0, resp.StatusCode, errors.New("peer response exceeded safety cap")
	}

	n, err := store.UnpackBatch(payload, strings.ToLower(strings.TrimSpace(resp.Header.Get("Content-Encoding"))))
	return n, resp.StatusCode, err
}

// CloseIdleConnections releases pooled peer HTTP connections on worker shutdown.
func (p *Pool) CloseIdleConnections() {
	if p != nil && p.http != nil {
		p.http.CloseIdleConnections()
	}
}

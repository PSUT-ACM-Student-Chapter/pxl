package checker

import (
	"bufio"
	"bytes"
	"container/heap"
	"errors"
	"fmt"
	"io"
	"math"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"
)

const (
	streamBufSize       = 64 * 1024        // 64 KiB per-stream read buffer
	maxSingleTokenBytes = 32 * 1024 * 1024 // 32 MiB cap matching cas.MaxObjectBytes
)

var errTokenTooLarge = errors.New("output token/line exceeds 32 MiB safety limit")

// Outcome is the result of checking contestant output against expected jury output.
type Outcome struct {
	OK      bool
	Message string
}

// CheckStandard runs in-process standard ICPC checkers (wcmp, ncmp, lcmp, rcmp4/6/9, yesno)
// on in-memory strings by delegating to the 64 KiB streaming comparator.
func CheckStandard(kind string, expected, actual string) Outcome {
	return CheckStandardReader(kind, strings.NewReader(expected), strings.NewReader(actual))
}

// CheckStandardReader streams expected and actual outputs through 64 KiB buffered readers
// so 50+ MiB testcase outputs validate in milliseconds with constant ~256 KiB memory
// (zero full-file allocations or strings.Fields slices).
func CheckStandardReader(kind string, expected, actual io.Reader) Outcome {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "", "default", "wcmp", "std::wcmp.cpp":
		return checkTokensStream(expected, actual, func(exp, act []byte) (bool, string) {
			if !bytes.Equal(exp, act) {
				return false, fmt.Sprintf("expected %q, found %q", truncateBytes(exp, 40), truncateBytes(act, 40))
			}
			return true, ""
		})
	case "ncmp", "std::ncmp.cpp":
		return checkTokensStream(expected, actual, func(exp, act []byte) (bool, string) {
			if bytes.Equal(exp, act) {
				// Fast path: identical ASCII digits don't need ParseInt unless malformed; still validate integer format
				// if it matches existing semantics (existing ncmp accepted equal non-int tokens via exp == act fallback).
				return true, ""
			}
			expStr := string(exp)
			actStr := string(act)
			ei, err1 := strconv.ParseInt(expStr, 10, 64)
			ai, err2 := strconv.ParseInt(actStr, 10, 64)
			if err1 != nil || err2 != nil {
				return false, fmt.Sprintf("expected integer %q, found %q", truncate(expStr, 40), truncate(actStr, 40))
			}
			if ei != ai {
				return false, fmt.Sprintf("expected %d, found %d", ei, ai)
			}
			return true, ""
		})
	case "yesno", "std::yesno.cpp":
		return checkTokensStream(expected, actual, func(exp, act []byte) (bool, string) {
			if !equalFoldBytes(exp, act) {
				return false, fmt.Sprintf("expected %q, found %q", truncateBytes(exp, 40), truncateBytes(act, 40))
			}
			return true, ""
		})
	case "rcmp4", "std::rcmp4.cpp":
		return checkFloatsStream(expected, actual, 1e-4)
	case "rcmp6", "std::rcmp6.cpp":
		return checkFloatsStream(expected, actual, 1e-6)
	case "rcmp9", "std::rcmp9.cpp":
		return checkFloatsStream(expected, actual, 1e-9)
	case "lcmp", "std::lcmp.cpp":
		return checkLinesStream(expected, actual)
	default:
		return checkTokensStream(expected, actual, func(exp, act []byte) (bool, string) {
			if !bytes.Equal(exp, act) {
				return false, fmt.Sprintf("expected %q, found %q", truncateBytes(exp, 40), truncateBytes(act, 40))
			}
			return true, ""
		})
	}
}

type tokenScanner struct {
	r          io.Reader
	raw        []byte
	pos        int
	end        int
	eof        bool
	pendingErr error
	buf        []byte // spill buffer used only when a single token spans a 64 KiB chunk boundary
}

func newTokenScanner(r io.Reader) *tokenScanner {
	return &tokenScanner{
		r:   r,
		raw: make([]byte, streamBufSize),
		buf: make([]byte, 0, 256),
	}
}

func isASCIISpace(b byte) bool {
	return b == ' ' || b == '\n' || b == '\r' || b == '\t' || b == '\v' || b == '\f'
}

func (s *tokenScanner) fill() error {
	if s.pendingErr != nil {
		err := s.pendingErr
		s.pendingErr = nil
		return err
	}
	if s.eof {
		return nil
	}
	for {
		n, err := s.r.Read(s.raw)
		if n > 0 {
			s.pos = 0
			s.end = n
			if err != nil {
				if errors.Is(err, io.EOF) {
					s.eof = true
				} else {
					s.pendingErr = err
				}
			}
			return nil
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				s.eof = true
				s.pos = 0
				s.end = 0
				return nil
			}
			return err
		}
	}
}

// next reads the next whitespace-delimited token. In the common ASCII case where a token lies
// within the 64 KiB buffer, it returns a zero-copy subslice of s.raw directly without copying!
func (s *tokenScanner) next() ([]byte, bool, error) {
	// 1. Skip leading whitespace.
	for {
		if s.pos >= s.end {
			if err := s.fill(); err != nil {
				return nil, false, err
			}
			if s.pos >= s.end {
				return nil, false, nil
			}
		}
		for s.pos < s.end {
			b := s.raw[s.pos]
			if b < utf8.RuneSelf {
				if isASCIISpace(b) {
					s.pos++
					continue
				}
				goto startToken
			}
			// Non-ASCII UTF-8 whitespace check (rare fallback; loops until FullRune or EOF).
			ru, sz, err := s.peekRune()
			if err != nil {
				return nil, false, err
			}
			if unicode.IsSpace(ru) {
				s.pos += sz
				continue
			}
			goto startToken
		}
	}

startToken:
	// 2. Fast-path scan within current 64 KiB chunk (zero-copy when delimiter is in-chunk!).
	start := s.pos
	for s.pos < s.end {
		b := s.raw[s.pos]
		if b < utf8.RuneSelf {
			if isASCIISpace(b) {
				tok := s.raw[start:s.pos]
				s.pos++
				return tok, true, nil
			}
			s.pos++
			continue
		}
		if !utf8.FullRune(s.raw[s.pos:s.end]) && !s.eof {
			// Multi-byte UTF-8 rune split across 64 KiB boundary: spill token prefix before refilling!
			break
		}
		ru, sz := utf8.DecodeRune(s.raw[s.pos:s.end])
		if unicode.IsSpace(ru) {
			tok := s.raw[start:s.pos]
			s.pos += sz
			return tok, true, nil
		}
		s.pos += sz
	}

	// If EOF already reached with no deferred read error, return directly from s.raw without copying!
	if s.eof && s.pendingErr == nil {
		return s.raw[start:s.pos], true, nil
	}

	// Token crosses 64 KiB chunk boundary: spill into s.buf and keep scanning.
	s.buf = append(s.buf[:0], s.raw[start:s.pos]...)
	for {
		if s.pos < s.end {
			// Compact remaining 1-3 trailing bytes of a split UTF-8 rune and top up.
			if err := s.compactAndFill(); err != nil {
				return nil, false, err
			}
		} else {
			if err := s.fill(); err != nil {
				return nil, false, err
			}
		}
		if s.pos >= s.end {
			return s.buf, true, nil
		}
		segStart := s.pos
		for s.pos < s.end {
			b := s.raw[s.pos]
			if b < utf8.RuneSelf {
				if isASCIISpace(b) {
					if len(s.buf)+(s.pos-segStart) > maxSingleTokenBytes {
						return nil, false, errTokenTooLarge
					}
					s.buf = append(s.buf, s.raw[segStart:s.pos]...)
					s.pos++
					return s.buf, true, nil
				}
				s.pos++
				continue
			}
			if !utf8.FullRune(s.raw[s.pos:s.end]) && !s.eof {
				break
			}
			ru, sz := utf8.DecodeRune(s.raw[s.pos:s.end])
			if unicode.IsSpace(ru) {
				if len(s.buf)+(s.pos-segStart) > maxSingleTokenBytes {
					return nil, false, errTokenTooLarge
				}
				s.buf = append(s.buf, s.raw[segStart:s.pos]...)
				s.pos += sz
				return s.buf, true, nil
			}
			s.pos += sz
		}
		if len(s.buf)+(s.pos-segStart) > maxSingleTokenBytes {
			return nil, false, errTokenTooLarge
		}
		s.buf = append(s.buf, s.raw[segStart:s.pos]...)
		if s.eof && s.pos >= s.end && s.pendingErr == nil {
			return s.buf, true, nil
		}
	}
}

func (s *tokenScanner) compactAndFill() error {
	rem := s.raw[s.pos:s.end]
	nRem := copy(s.raw[0:], rem)
	s.pos = 0
	s.end = nRem
	if s.pendingErr != nil {
		err := s.pendingErr
		s.pendingErr = nil
		return err
	}
	if s.eof {
		return nil
	}
	for {
		n, err := s.r.Read(s.raw[nRem:])
		if n > 0 {
			s.end += n
			if err != nil {
				if errors.Is(err, io.EOF) {
					s.eof = true
				} else {
					s.pendingErr = err
				}
			}
			return nil
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				s.eof = true
				return nil
			}
			return err
		}
	}
}

// peekRune decodes a UTF-8 rune at s.raw[s.pos:] during whitespace skipping,
// looping compactAndFill until a full rune (or EOF) is buffered and propagating any I/O error.
func (s *tokenScanner) peekRune() (rune, int, error) {
	for !utf8.FullRune(s.raw[s.pos:s.end]) && !s.eof {
		if err := s.compactAndFill(); err != nil {
			return 0, 0, err
		}
	}
	ru, sz := utf8.DecodeRune(s.raw[s.pos:s.end])
	return ru, sz, nil
}

func checkTokensStream(expected, actual io.Reader, cmp func(exp, act []byte) (bool, string)) Outcome {
	expScan := newTokenScanner(expected)
	actScan := newTokenScanner(actual)
	count := 0
	for {
		expTok, expOK, expErr := expScan.next()
		if expErr != nil {
			return Outcome{OK: false, Message: fmt.Sprintf("expected stream error: %v", expErr)}
		}
		actTok, actOK, actErr := actScan.next()
		if actErr != nil {
			return Outcome{OK: false, Message: fmt.Sprintf("actual stream error: %v", actErr)}
		}
		if !expOK && !actOK {
			return Outcome{OK: true, Message: fmt.Sprintf("ok %d token(s)", count)}
		}
		if !expOK {
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("extra output at token %d: found %q", count+1, truncateBytes(actTok, 40)),
			}
		}
		if !actOK {
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("unexpected EOF at token %d: expected %q", count+1, truncateBytes(expTok, 40)),
			}
		}
		count++
		if ok, msg := cmp(expTok, actTok); !ok {
			return Outcome{OK: false, Message: fmt.Sprintf("token %d: %s", count, msg)}
		}
	}
}

func checkFloatsStream(expected, actual io.Reader, eps float64) Outcome {
	return checkTokensStream(expected, actual, func(exp, act []byte) (bool, string) {
		expStr := string(exp)
		actStr := string(act)
		ef, err1 := strconv.ParseFloat(expStr, 64)
		af, err2 := strconv.ParseFloat(actStr, 64)
		if err1 != nil || err2 != nil || math.IsNaN(ef) || math.IsInf(ef, 0) || math.IsNaN(af) || math.IsInf(af, 0) {
			return false, fmt.Sprintf("expected float %q, found %q", truncate(expStr, 32), truncate(actStr, 32))
		}
		absErr := math.Abs(ef - af)
		relErr := absErr / math.Max(1.0, math.Abs(ef))
		if absErr > eps && relErr > eps {
			return false, fmt.Sprintf("expected %.10g, found %.10g (err %.3e > %.0e)", ef, af, math.Min(absErr, relErr), eps)
		}
		return true, ""
	})
}

type lineScanner struct {
	r   *bufio.Reader
	buf []byte
}

func newLineScanner(r io.Reader) *lineScanner {
	return &lineScanner{
		r:   bufio.NewReaderSize(r, streamBufSize),
		buf: make([]byte, 0, 256),
	}
}

// nextNonEmpty skips blank lines and returns (leadingBlankLines, trimmedLine, ok, err).
// Trailing blank lines at EOF are naturally dropped without buffering the file in RAM!
func (ls *lineScanner) nextNonEmpty() (int, []byte, bool, error) {
	blanks := 0
	for {
		ls.buf = ls.buf[:0]
		eof := false
		for {
			chunk, err := ls.r.ReadSlice('\n')
			if len(ls.buf)+len(chunk) > maxSingleTokenBytes {
				return 0, nil, false, errTokenTooLarge
			}
			ls.buf = append(ls.buf, chunk...)
			if err == nil {
				break
			}
			if errors.Is(err, bufio.ErrBufferFull) {
				continue
			}
			if errors.Is(err, io.EOF) {
				eof = true
				break
			}
			return 0, nil, false, err
		}
		if eof && len(ls.buf) == 0 {
			return 0, nil, false, nil
		}
		// Strip trailing '\n' (and paired '\r' in CRLF), plus trailing ASCII spaces/tabs (matching lcmp semantics).
		line := ls.buf
		hadLF := len(line) > 0 && line[len(line)-1] == '\n'
		if hadLF {
			line = line[:len(line)-1]
			if len(line) > 0 && line[len(line)-1] == '\r' {
				line = line[:len(line)-1]
			}
		}
		line = bytes.TrimRight(line, " \t")
		if len(line) == 0 {
			blanks++
			if eof {
				return 0, nil, false, nil
			}
			continue
		}
		return blanks, line, true, nil
	}
}

func checkLinesStream(expected, actual io.Reader) Outcome {
	expScan := newLineScanner(expected)
	actScan := newLineScanner(actual)
	lineNum := 0
	for {
		expBlanks, expLine, expOK, expErr := expScan.nextNonEmpty()
		if expErr != nil {
			return Outcome{OK: false, Message: fmt.Sprintf("expected stream error: %v", expErr)}
		}
		actBlanks, actLine, actOK, actErr := actScan.nextNonEmpty()
		if actErr != nil {
			return Outcome{OK: false, Message: fmt.Sprintf("actual stream error: %v", actErr)}
		}
		if !expOK && !actOK {
			return Outcome{OK: true, Message: fmt.Sprintf("ok %d line(s)", lineNum)}
		}
		if !expOK {
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("extra line %d: found %q", lineNum+actBlanks+1, truncateBytes(actLine, 40)),
			}
		}
		if !actOK {
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("unexpected EOF at line %d: expected %q", lineNum+expBlanks+1, truncateBytes(expLine, 40)),
			}
		}
		if expBlanks != actBlanks {
			minB := expBlanks
			if actBlanks < minB {
				minB = actBlanks
			}
			diffLine := lineNum + minB + 1
			if expBlanks > actBlanks {
				return Outcome{
					OK:      false,
					Message: fmt.Sprintf("line %d differs: expected \"\", found %q", diffLine, truncateBytes(actLine, 40)),
				}
			}
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("line %d differs: expected %q, found \"\"", diffLine, truncateBytes(expLine, 40)),
			}
		}
		lineNum += expBlanks + 1
		if !bytes.Equal(expLine, actLine) {
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("line %d differs: expected %q, found %q", lineNum, truncateBytes(expLine, 40), truncateBytes(actLine, 40)),
			}
		}
	}
}

func equalFoldBytes(a, b []byte) bool {
	if len(a) == len(b) {
		allASCII := true
		for i := range a {
			ca, cb := a[i], b[i]
			if ca >= utf8.RuneSelf || cb >= utf8.RuneSelf {
				allASCII = false
				break
			}
			if ca >= 'A' && ca <= 'Z' {
				ca += 'a' - 'A'
			}
			if cb >= 'A' && cb <= 'Z' {
				cb += 'a' - 'A'
			}
			if ca != cb {
				return false
			}
		}
		if allASCII {
			return true
		}
	}
	return strings.EqualFold(string(a), string(b))
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}

func truncateBytes(b []byte, max int) string {
	if len(b) <= max {
		return string(b)
	}
	return string(b[:max]) + "..."
}

// KillRateTracker maintains per-problem, per-testcase EWMA failure probability and runtime
// so ICPC fail-fast judging runs samples first, then highest Smith's Rule ratio
// (failRate / max(avgRuntimeMs, 1ms)) secret testcases first via a binary max-heap.
type KillRateTracker struct {
	mu       sync.RWMutex
	alpha    float64
	seq      uint64
	stats    map[string]map[string]*caseStats
	lastUsed map[string]uint64
}

type caseStats struct {
	failRate     float64
	avgRuntimeMs float64
	observations int
	kills        int
}

func NewKillRateTracker() *KillRateTracker {
	return &KillRateTracker{
		alpha:    0.25,
		stats:    make(map[string]map[string]*caseStats),
		lastUsed: make(map[string]uint64),
	}
}

// RecordOutcome updates the EWMA failure rate and average runtime (ms) for (problemKey, caseName).
// Initializes failRate conservatively (`alpha * failSample`) so a single lucky failure does not
// outrank proven high-kill-rate testcases.
func (k *KillRateTracker) RecordOutcome(problemKey, caseName string, failed bool, runtimeMs int) {
	if problemKey == "" || caseName == "" {
		return
	}
	ms := float64(runtimeMs)
	if ms < 1.0 {
		ms = 1.0
	}
	failSample := 0.0
	if failed {
		failSample = 1.0
	}

	k.mu.Lock()
	defer k.mu.Unlock()
	k.seq++
	m := k.stats[problemKey]
	if m == nil {
		if len(k.stats) >= 128 {
			// Evict least-recently-used problem so active contest problems stay warm.
			var oldestKey string
			var oldestSeq uint64 = ^uint64(0)
			for key, usedSeq := range k.lastUsed {
				if usedSeq < oldestSeq {
					oldestSeq = usedSeq
					oldestKey = key
				}
			}
			if oldestKey != "" {
				delete(k.stats, oldestKey)
				delete(k.lastUsed, oldestKey)
			}
		}
		m = make(map[string]*caseStats)
		k.stats[problemKey] = m
	}
	k.lastUsed[problemKey] = k.seq

	st := m[caseName]
	if st == nil {
		st = &caseStats{
			failRate:     k.alpha * failSample,
			avgRuntimeMs: ms,
			observations: 1,
		}
		if failed {
			st.kills = 1
		}
		m[caseName] = st
		return
	}
	st.failRate = k.alpha*failSample + (1.0-k.alpha)*st.failRate
	st.avgRuntimeMs = k.alpha*ms + (1.0-k.alpha)*st.avgRuntimeMs
	st.observations++
	if failed {
		st.kills++
	}
}

// RecordKill records a failing testcase observation with default 10ms runtime (backwards-compatible helper).
func (k *KillRateTracker) RecordKill(problemKey, caseName string) {
	k.RecordOutcome(problemKey, caseName, true, 10)
}

const minActiveFailRate = 1e-4

// Score returns the Smith's Rule priority ratio: failRate / max(avgRuntimeMs, 1.0).
// Returns 0 when the testcase has never killed a submission or has decayed below 1e-4.
func (k *KillRateTracker) Score(problemKey, caseName string) float64 {
	k.mu.RLock()
	defer k.mu.RUnlock()
	m := k.stats[problemKey]
	if m == nil {
		return 0
	}
	st := m[caseName]
	if st == nil || st.kills == 0 || st.failRate < minActiveFailRate {
		return 0
	}
	denom := st.avgRuntimeMs
	if denom < 1.0 {
		denom = 1.0
	}
	return st.failRate / denom
}

// OrderItem is a minimal descriptor used by Smith's Rule max-heap ordering.
type OrderItem struct {
	Index   int
	Ordinal int
	Name    string
	Score   float64
}

type smithMaxHeap []OrderItem

func (h smithMaxHeap) Len() int { return len(h) }
func (h smithMaxHeap) Less(i, j int) bool {
	if h[i].Score != h[j].Score {
		return h[i].Score > h[j].Score
	}
	if h[i].Ordinal != h[j].Ordinal {
		return h[i].Ordinal < h[j].Ordinal
	}
	return h[i].Name < h[j].Name
}
func (h smithMaxHeap) Swap(i, j int) { h[i], h[j] = h[j], h[i] }
func (h *smithMaxHeap) Push(x any)   { *h = append(*h, x.(OrderItem)) }
func (h *smithMaxHeap) Pop() any {
	old := *h
	n := len(old)
	item := old[n-1]
	*h = old[:n-1]
	return item
}

// OrderIndicesBySmithRule builds a binary max-heap over items and returns their original indices
// sorted by descending Smith's Rule score (ties broken by ascending Ordinal, then Name).
func (k *KillRateTracker) OrderIndicesBySmithRule(problemKey string, items []OrderItem) []int {
	h := make(smithMaxHeap, len(items))
	k.mu.RLock()
	m := k.stats[problemKey]
	for i, it := range items {
		score := 0.0
		if m != nil {
			if st := m[it.Name]; st != nil && st.kills > 0 && st.failRate >= minActiveFailRate {
				denom := st.avgRuntimeMs
				if denom < 1.0 {
					denom = 1.0
				}
				score = st.failRate / denom
			}
		}
		it.Score = score
		h[i] = it
	}
	k.mu.RUnlock()

	heap.Init(&h)
	out := make([]int, 0, len(items))
	for h.Len() > 0 {
		top := heap.Pop(&h).(OrderItem)
		out = append(out, top.Index)
	}
	return out
}

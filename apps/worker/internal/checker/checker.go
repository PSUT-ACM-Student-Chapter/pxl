package checker

import (
	"container/heap"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
)

// Outcome is the result of checking contestant output against expected jury output.
type Outcome struct {
	OK      bool
	Message string
}

// CheckStandard runs in-process standard ICPC checkers (wcmp, ncmp, lcmp, rcmp4/6/9, yesno),
// eliminating subprocess overhead for ~90% of contest problems.
func CheckStandard(kind string, expected, actual string) Outcome {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "", "default", "wcmp", "std::wcmp.cpp":
		return checkTokens(expected, actual, func(exp, act string) (bool, string) {
			if exp != act {
				return false, fmt.Sprintf("expected %q, found %q", truncate(exp, 40), truncate(act, 40))
			}
			return true, ""
		})
	case "ncmp", "std::ncmp.cpp":
		return checkTokens(expected, actual, func(exp, act string) (bool, string) {
			ei, err1 := strconv.ParseInt(exp, 10, 64)
			ai, err2 := strconv.ParseInt(act, 10, 64)
			if err1 != nil || err2 != nil {
				if exp == act {
					return true, ""
				}
				return false, fmt.Sprintf("expected integer %q, found %q", truncate(exp, 40), truncate(act, 40))
			}
			if ei != ai {
				return false, fmt.Sprintf("expected %d, found %d", ei, ai)
			}
			return true, ""
		})
	case "yesno", "std::yesno.cpp":
		return checkTokens(expected, actual, func(exp, act string) (bool, string) {
			if !strings.EqualFold(exp, act) {
				return false, fmt.Sprintf("expected %q, found %q", exp, act)
			}
			return true, ""
		})
	case "rcmp4", "std::rcmp4.cpp":
		return checkFloats(expected, actual, 1e-4)
	case "rcmp6", "std::rcmp6.cpp":
		return checkFloats(expected, actual, 1e-6)
	case "rcmp9", "std::rcmp9.cpp":
		return checkFloats(expected, actual, 1e-9)
	case "lcmp", "std::lcmp.cpp":
		return checkLines(expected, actual)
	default:
		return checkTokens(expected, actual, func(exp, act string) (bool, string) {
			if exp != act {
				return false, fmt.Sprintf("expected %q, found %q", truncate(exp, 40), truncate(act, 40))
			}
			return true, ""
		})
	}
}

func checkTokens(expected, actual string, cmp func(exp, act string) (bool, string)) Outcome {
	expTok := strings.Fields(expected)
	actTok := strings.Fields(actual)
	n := len(expTok)
	if len(actTok) < n {
		n = len(actTok)
	}
	for i := 0; i < n; i++ {
		if ok, msg := cmp(expTok[i], actTok[i]); !ok {
			return Outcome{OK: false, Message: fmt.Sprintf("token %d: %s", i+1, msg)}
		}
	}
	if len(expTok) != len(actTok) {
		return Outcome{
			OK:      false,
			Message: fmt.Sprintf("expected %d token(s), found %d", len(expTok), len(actTok)),
		}
	}
	return Outcome{OK: true, Message: fmt.Sprintf("ok %d token(s)", len(expTok))}
}

func checkFloats(expected, actual string, eps float64) Outcome {
	return checkTokens(expected, actual, func(exp, act string) (bool, string) {
		ef, err1 := strconv.ParseFloat(exp, 64)
		af, err2 := strconv.ParseFloat(act, 64)
		if err1 != nil || err2 != nil || math.IsNaN(af) || math.IsInf(af, 0) {
			return false, fmt.Sprintf("expected float %q, found %q", truncate(exp, 32), truncate(act, 32))
		}
		absErr := math.Abs(ef - af)
		relErr := absErr / math.Max(1.0, math.Abs(ef))
		if absErr > eps && relErr > eps {
			return false, fmt.Sprintf("expected %.10g, found %.10g (err %.3e > %.0e)", ef, af, math.Min(absErr, relErr), eps)
		}
		return true, ""
	})
}

func checkLines(expected, actual string) Outcome {
	norm := func(s string) []string {
		s = strings.ReplaceAll(s, "\r\n", "\n")
		lines := strings.Split(s, "\n")
		for len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
			lines = lines[:len(lines)-1]
		}
		for i := range lines {
			lines[i] = strings.TrimRight(lines[i], " \t")
		}
		return lines
	}
	expLines := norm(expected)
	actLines := norm(actual)
	n := len(expLines)
	if len(actLines) < n {
		n = len(actLines)
	}
	for i := 0; i < n; i++ {
		if expLines[i] != actLines[i] {
			return Outcome{
				OK:      false,
				Message: fmt.Sprintf("line %d differs: expected %q, found %q", i+1, truncate(expLines[i], 40), truncate(actLines[i], 40)),
			}
		}
	}
	if len(expLines) != len(actLines) {
		return Outcome{OK: false, Message: fmt.Sprintf("expected %d line(s), found %d", len(expLines), len(actLines))}
	}
	return Outcome{OK: true, Message: fmt.Sprintf("ok %d line(s)", len(expLines))}
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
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

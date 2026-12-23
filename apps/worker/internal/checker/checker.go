package checker

import (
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

// KillRateTracker maintains per-problem, per-testcase failure counts so ICPC fail-fast
// judging runs samples first, then highest-kill-rate secret testcases first (3x-5x less CPU).
type KillRateTracker struct {
	mu     sync.RWMutex
	counts map[string]map[string]int
}

func NewKillRateTracker() *KillRateTracker {
	return &KillRateTracker{counts: make(map[string]map[string]int)}
}

// RecordKill increments the kill counter for (problemKey, caseName).
func (k *KillRateTracker) RecordKill(problemKey, caseName string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	m := k.counts[problemKey]
	if m == nil {
		if len(k.counts) >= 128 {
			// Bound memory across long-running worker lifetimes.
			for oldKey := range k.counts {
				delete(k.counts, oldKey)
				break
			}
		}
		m = make(map[string]int)
		k.counts[problemKey] = m
	}
	m[caseName]++
}

// Score returns the historical kill count for a testcase.
func (k *KillRateTracker) Score(problemKey, caseName string) int {
	k.mu.RLock()
	defer k.mu.RUnlock()
	if m := k.counts[problemKey]; m != nil {
		return m[caseName]
	}
	return 0
}

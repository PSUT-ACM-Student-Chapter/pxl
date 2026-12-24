package corpus

import (
	"math/rand/v2"
	"strings"
	"testing"
)

func TestPickSolutionRespectsMixAndNonce(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	s1 := PickSolution(Mix{AC: 100}, rng, 42, false)
	if s1.ExpectedVerdict != "AC" {
		t.Fatalf("expected AC, got %s", s1.ExpectedVerdict)
	}
	if !strings.Contains(s1.Code, "lab-run-42") {
		t.Fatalf("expected unique nonce comment in code")
	}
	s2 := PickSolution(Mix{CE: 100}, rng, 0, true)
	if s2.ExpectedVerdict != "CE" || strings.Contains(s2.Code, "lab-run-") {
		t.Fatalf("expected clean CE code without nonce, got %+v", s2)
	}
}

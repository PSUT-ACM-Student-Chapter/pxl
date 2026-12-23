package checker

import "testing"

func TestStandardCheckers(t *testing.T) {
	if res := CheckStandard("wcmp", "hello   world\n", "hello world"); !res.OK {
		t.Fatalf("wcmp failed: %s", res.Message)
	}
	if res := CheckStandard("ncmp", "10 20", "10 21"); res.OK {
		t.Fatal("ncmp should reject 20 vs 21")
	}
	if res := CheckStandard("yesno", "YES\nno", "yes NO"); !res.OK {
		t.Fatalf("yesno failed: %s", res.Message)
	}
	if res := CheckStandard("rcmp6", "3.14159265", "3.141593"); !res.OK {
		t.Fatalf("rcmp6 failed: %s", res.Message)
	}
	if res := CheckStandard("rcmp9", "1.0", "1.0001"); res.OK {
		t.Fatal("rcmp9 should reject 1e-4 diff")
	}
	if res := CheckStandard("lcmp", "a  \nb\n\n", "a\nb"); !res.OK {
		t.Fatalf("lcmp failed: %s", res.Message)
	}
}

func TestKillRateTrackerSmithRuleHeap(t *testing.T) {
	tr := NewKillRateTracker()
	// Slow killer: 50% fail rate at 1000ms
	tr.RecordOutcome("prob-A", "slow-killer", true, 1000)
	tr.RecordOutcome("prob-A", "slow-killer", false, 1000)
	// Fast killer: 50% fail rate at 10ms -> 100x higher Smith's Rule ratio
	tr.RecordOutcome("prob-A", "fast-killer", true, 10)
	tr.RecordOutcome("prob-A", "fast-killer", false, 10)
	// Never fails
	tr.RecordOutcome("prob-A", "always-pass", false, 2)

	if tr.Score("prob-A", "fast-killer") <= tr.Score("prob-A", "slow-killer") {
		t.Fatalf("expected fast-killer score (%f) > slow-killer score (%f)",
			tr.Score("prob-A", "fast-killer"), tr.Score("prob-A", "slow-killer"))
	}
	if tr.Score("prob-A", "always-pass") != 0 || tr.Score("prob-A", "unseen") != 0 {
		t.Fatalf("expected non-killing cases to score 0")
	}

	items := []OrderItem{
		{Index: 0, Ordinal: 1, Name: "unseen"},
		{Index: 1, Ordinal: 2, Name: "slow-killer"},
		{Index: 2, Ordinal: 3, Name: "fast-killer"},
		{Index: 3, Ordinal: 4, Name: "always-pass"},
	}
	ordered := tr.OrderIndicesBySmithRule("prob-A", items)
	want := []int{2, 1, 0, 3}
	for i, w := range want {
		if ordered[i] != w {
			t.Fatalf("smith order mismatch at %d: got %v, want %v", i, ordered, want)
		}
	}
}

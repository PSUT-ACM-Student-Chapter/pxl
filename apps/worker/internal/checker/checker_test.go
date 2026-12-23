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

func TestKillRateTracker(t *testing.T) {
	tr := NewKillRateTracker()
	tr.RecordKill("prob-A", "17")
	tr.RecordKill("prob-A", "17")
	tr.RecordKill("prob-A", "03")
	if tr.Score("prob-A", "17") != 2 || tr.Score("prob-A", "03") != 1 || tr.Score("prob-A", "01") != 0 {
		t.Fatalf("unexpected kill scores")
	}
}

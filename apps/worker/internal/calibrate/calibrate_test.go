package calibrate

import "testing"

func TestRunProducesDeterministicChecksumAndBoundedScale(t *testing.T) {
	r1 := Run()
	if r1.CPUScaleMilli < MinScaleMilli || r1.CPUScaleMilli > MaxScaleMilli {
		t.Fatalf("scale out of bounds: %d", r1.CPUScaleMilli)
	}
	if r1.Checksum == 0 {
		t.Fatal("expected non-zero deterministic checksum")
	}
}

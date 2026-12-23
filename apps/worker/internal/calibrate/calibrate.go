package calibrate

import (
	"sort"
	"time"
)

// ReferenceBaselineMs is the canonical elapsed time (ms) for RunBenchmark() on a standard
// 1.00x reference x86_64 core. Machines slower than reference report cpuScaleMilli > 1000
// (e.g. 1250 = 1.25x slower), while faster machines report < 1000 (e.g. 800 = 0.80x).
const (
	ReferenceBaselineMs = 350.0
	MinScaleMilli       = 250
	MaxScaleMilli       = 4000
)

// Result holds the outcome of the deterministic multi-workload CPU calibration suite.
type Result struct {
	CPUScaleMilli int
	ElapsedMs     int64
	Checksum      uint64
}

// Run executes a deterministic integer ALU + cache-heavy sieve + STL-style sort benchmark
// and computes the worker's CPU speed factor (cpuScaleMilli).
func Run() Result {
	start := time.Now()
	var checksum uint64

	// 1. Integer ALU / xorshift loop (compute-bound)
	x := uint64(0x9e3779b97f4a7c15)
	for i := 0; i < 40_000_000; i++ {
		x ^= x << 13
		x ^= x >> 7
		x ^= x << 17
		x += uint64(i)
	}
	checksum ^= x

	// 2. Sieve of Eratosthenes up to 1,500,000 (L2/L3 cache bandwidth)
	const limit = 1_500_000
	comp := make([]byte, limit+1)
	primes := uint64(0)
	for p := 2; p*p <= limit; p++ {
		if comp[p] == 0 {
			for m := p * p; m <= limit; m += p {
				comp[m] = 1
			}
		}
	}
	for i := 2; i <= limit; i++ {
		if comp[i] == 0 {
			primes++
		}
	}
	checksum ^= primes * 2654435761

	// 3. Deterministic slice sort (branch prediction & memory swaps)
	const n = 200_000
	arr := make([]int, n)
	v := uint64(42)
	for i := 0; i < n; i++ {
		v = v*6364136223846793005 + 1442695040888963407
		arr[i] = int(v >> 33)
	}
	sort.Ints(arr)
	checksum ^= uint64(arr[n/2])

	elapsedMs := time.Since(start).Milliseconds()
	if elapsedMs < 1 {
		elapsedMs = 1
	}

	rawScale := int((float64(elapsedMs) / ReferenceBaselineMs) * 1000.0)
	if rawScale < MinScaleMilli {
		rawScale = MinScaleMilli
	}
	if rawScale > MaxScaleMilli {
		rawScale = MaxScaleMilli
	}

	return Result{
		CPUScaleMilli: rawScale,
		ElapsedMs:     elapsedMs,
		Checksum:      checksum,
	}
}

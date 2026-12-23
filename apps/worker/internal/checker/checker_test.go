package checker

import (
	"io"
	"runtime"
	"strings"
	"testing"
)

func TestStandardCheckers(t *testing.T) {
	if res := CheckStandard("wcmp", "hello   world\n", "hello world"); !res.OK {
		t.Fatalf("wcmp failed: %s", res.Message)
	}
	if res := CheckStandard("ncmp", "10 20", "10 21"); res.OK {
		t.Fatal("ncmp should reject 20 vs 21")
	}
	if res := CheckStandard("ncmp", "0010 20", "10 20"); !res.OK {
		t.Fatalf("ncmp should accept numeric equality 0010 == 10: %s", res.Message)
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
	if res := CheckStandard("rcmp6", "1.0", "NaN"); res.OK {
		t.Fatal("rcmp6 should reject NaN")
	}
	if res := CheckStandard("lcmp", "a  \r\n\r\nb\t \n\n", "a\n\nb"); !res.OK {
		t.Fatalf("lcmp failed: %s", res.Message)
	}
	if res := CheckStandard("lcmp", "a\n\nb\n", "a\nb\n"); res.OK {
		t.Fatal("lcmp should detect missing interior blank line")
	}
	if res := CheckStandard("lcmp", " \n\t\n", ""); !res.OK {
		t.Fatalf("lcmp blank-only output should match empty: %s", res.Message)
	}
	if res := CheckStandard("wcmp", "a b", "a"); res.OK {
		t.Fatal("wcmp should detect unexpected EOF")
	}
	if res := CheckStandard("wcmp", "a", "a b"); res.OK {
		t.Fatal("wcmp should detect extra output")
	}
	// Long token/line spanning multiple 64 KiB buffer refills
	longTok := strings.Repeat("x", 150*1024)
	if res := CheckStandard("wcmp", longTok+" end", longTok+"\nend\n"); !res.OK {
		t.Fatalf("wcmp failed on >64 KiB token: %s", res.Message)
	}
	if res := CheckStandard("lcmp", longTok+"  \r\n", longTok+"\n"); !res.OK {
		t.Fatalf("lcmp failed on >64 KiB line: %s", res.Message)
	}
}

type oneByteReader struct {
	data []byte
	pos  int
	err  error
}

func (r *oneByteReader) Read(p []byte) (int, error) {
	if r.pos >= len(r.data) {
		if r.err != nil {
			return 0, r.err
		}
		return 0, io.EOF
	}
	p[0] = r.data[r.pos]
	r.pos++
	if r.pos >= len(r.data) && r.err != nil {
		return 1, r.err
	}
	return 1, nil
}

func TestStreamingSplitUTF8WhitespaceAndReadError(t *testing.T) {
	// 3-byte UTF-8 ideographic space U+3000 (0xE3 0x80 0x80) delivered 1 byte at a time
	// must NOT emit a phantom empty token!
	withUTF8Space := []byte("\u3000hello\u3000world\u3000")
	res := CheckStandardReader("wcmp", strings.NewReader("hello world"), &oneByteReader{data: withUTF8Space})
	if !res.OK {
		t.Fatalf("expected split 3-byte UTF-8 whitespace to match cleanly, got: %s", res.Message)
	}

	// Non-EOF error returned alongside the final byte must propagate instead of silently succeeding.
	errRes := CheckStandardReader("wcmp", strings.NewReader("ok"), &oneByteReader{data: []byte("ok"), err: io.ErrUnexpectedEOF})
	if errRes.OK {
		t.Fatalf("expected non-EOF read error to fail check, got OK: %s", errRes.Message)
	}
}

// repeatingReader streams a fixed pattern up to totalBytes with O(1) memory for 50+ MiB tests.
type repeatingReader struct {
	pattern []byte
	pos     int64
	total   int64
}

func (r *repeatingReader) Read(p []byte) (int, error) {
	if r.pos >= r.total {
		return 0, io.EOF
	}
	rem := r.total - r.pos
	if int64(len(p)) > rem {
		p = p[:rem]
	}
	written := 0
	plen := int64(len(r.pattern))
	for written < len(p) {
		off := int((r.pos + int64(written)) % plen)
		n := copy(p[written:], r.pattern[off:])
		written += n
	}
	r.pos += int64(written)
	return written, nil
}

func TestStreamingChecker50MBBoundedMemory(t *testing.T) {
	const sizeBytes = 50 * 1024 * 1024 // 50 MiB
	pattern := []byte("123456789 987654321 42424242\n")

	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)

	res := CheckStandardReader(
		"wcmp",
		&repeatingReader{pattern: pattern, total: sizeBytes},
		&repeatingReader{pattern: pattern, total: sizeBytes},
	)
	if !res.OK {
		t.Fatalf("50 MiB streaming wcmp failed: %s", res.Message)
	}

	lineRes := CheckStandardReader(
		"lcmp",
		&repeatingReader{pattern: pattern, total: sizeBytes},
		&repeatingReader{pattern: pattern, total: sizeBytes},
	)
	if !lineRes.OK {
		t.Fatalf("50 MiB streaming lcmp failed: %s", lineRes.Message)
	}

	runtime.ReadMemStats(&after)
	allocDelta := after.TotalAlloc - before.TotalAlloc
	// Comparing TWO 50 MiB streams twice (200 MiB total scanned) should allocate < 4 MiB total!
	if allocDelta > 4*1024*1024 {
		t.Fatalf("streaming checker allocated too much memory for 200 MiB scanned: %d bytes", allocDelta)
	}
}

func BenchmarkCheckStandardReader50MB(b *testing.B) {
	const sizeBytes = 50 * 1024 * 1024
	pattern := []byte("123456789 987654321 42424242\n")
	b.SetBytes(sizeBytes)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		res := CheckStandardReader(
			"wcmp",
			&repeatingReader{pattern: pattern, total: sizeBytes},
			&repeatingReader{pattern: pattern, total: sizeBytes},
		)
		if !res.OK {
			b.Fatalf("benchmark check failed: %s", res.Message)
		}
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

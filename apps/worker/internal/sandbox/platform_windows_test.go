//go:build windows

package sandbox

import (
	"runtime"
	"testing"
	"unsafe"
)

func TestWindowsJobObjectExtendedLimitInfoLayout(t *testing.T) {
	// Verify Win32 JOBOBJECT_EXTENDED_LIMIT_INFORMATION exact ABI size (144 bytes on amd64, 112 bytes on 386).
	got := unsafe.Sizeof(jobObjectExtendedLimitInfo{})
	if runtime.GOARCH == "amd64" && got != 144 {
		t.Fatalf("unexpected amd64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION size: got %d, want 144", got)
	}
	if runtime.GOARCH == "386" && got != 112 {
		t.Fatalf("unexpected 386 JOBOBJECT_EXTENDED_LIMIT_INFORMATION size: got %d, want 112", got)
	}
}

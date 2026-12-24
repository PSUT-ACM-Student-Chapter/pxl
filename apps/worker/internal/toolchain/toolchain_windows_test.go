//go:build windows

package toolchain

import (
	"strings"
	"testing"
)

func TestWindowsAppsStubDetection(t *testing.T) {
	if !isWindowsAppsStub(`C:\Users\Lab\AppData\Local\Microsoft\WindowsApps\python3.exe`) {
		t.Fatalf("expected WindowsApps python3 stub to be detected")
	}
	if isWindowsAppsStub(`C:\Python312\python.exe`) {
		t.Fatalf("did not expect real Python312 install to be flagged as WindowsApps stub")
	}
}

func TestPrependPathPreservesCaseInsensitivePath(t *testing.T) {
	env := prependPath([]string{"FOO=bar", "Path=C:\\Windows\\System32"}, []string{`C:\msys64\ucrt64\bin`})
	var got string
	for _, kv := range env {
		if strings.HasPrefix(strings.ToLower(kv), "path=") {
			got = kv
		}
	}
	if !strings.HasPrefix(got, `Path=C:\msys64\ucrt64\bin;C:\Windows\System32`) {
		t.Fatalf("unexpected PATH rewrite: %q", got)
	}
}

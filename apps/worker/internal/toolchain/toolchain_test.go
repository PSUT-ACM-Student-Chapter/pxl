package toolchain

import (
	"os/exec"
	"testing"
)

func TestResolveReturnsNonEmptyDefaults(t *testing.T) {
	bins := Resolve()
	if bins.Gpp == "" || bins.Javac == "" || bins.Java == "" || bins.Python == "" {
		t.Fatalf("expected non-empty resolved defaults, got %+v", bins)
	}
	cmd := exec.Command(bins.Gpp, "--version")
	ApplyEnv(cmd, bins.Gpp, bins.Javac, bins.Java, bins.Python)
}

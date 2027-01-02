package toolchain

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestResolveReturnsNonEmptyDefaults(t *testing.T) {
	b := Resolve()
	if b.Gpp == "" || b.Javac == "" || b.Java == "" || b.Python == "" {
		t.Fatalf("expected non-empty resolved toolchain binaries, got %+v", b)
	}
}

func TestApplyEnvStripsHostSecrets(t *testing.T) {
	t.Setenv("PXL_WORKER_TOKEN", "pxl_wrk_super_secret_token")
	t.Setenv("APP_SECRET", "top_secret_app_key")

	cmd := exec.Command("true")
	ApplyEnv(cmd)

	if len(cmd.Env) == 0 {
		t.Fatalf("expected non-empty allowlisted cmd.Env")
	}
	for _, kv := range cmd.Env {
		upper := strings.ToUpper(kv)
		if strings.HasPrefix(upper, "PXL_WORKER_TOKEN=") || strings.HasPrefix(upper, "APP_SECRET=") {
			t.Fatalf("secret env var leaked into process_dev cmd.Env: %s", kv)
		}
	}
	// Ensure PATH is preserved
	foundPath := false
	for _, kv := range cmd.Env {
		if strings.HasPrefix(strings.ToUpper(kv), "PATH=") {
			foundPath = true
			break
		}
	}
	if !foundPath && os.Getenv("PATH") != "" {
		t.Fatalf("expected PATH in allowlisted cmd.Env")
	}
}

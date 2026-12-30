package safety

import "testing"

func TestValidateTargetURLBlocksProductionAndCredentials(t *testing.T) {
	blocked := []string{
		"https://arena.psutacm.com",
		"https://judge.psutacm.com/",
		"http://psutacm.com",
		"https://ARENA.PSUTACM.COM.",
		"https://arena.psutacm.com..",
		"https://api.psutacm.com",
		"https://staging.arena.psutacm.com",
		"http://169.254.169.254/latest/meta-data/",
		"http://metadata.google.internal/",
		"http://0.0.0.0:3000",
		"http://user:pass@127.0.0.1:3000",
		"ftp://127.0.0.1:3000",
		"",
	}
	for _, raw := range blocked {
		if _, err := ValidateTargetURL(raw, "target"); err == nil {
			t.Fatalf("expected %q to be blocked", raw)
		}
	}

	allowed := []string{
		"http://127.0.0.1:3000",
		"http://localhost:3000/",
		"http://192.168.1.40:3000",
		"https://staging-arena.example.com",
	}
	for _, raw := range allowed {
		if _, err := ValidateTargetURL(raw, "target"); err != nil {
			t.Fatalf("expected %q to be allowed, got error: %v", raw, err)
		}
	}
}

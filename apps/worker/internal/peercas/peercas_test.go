package peercas

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/PSUT-ACM-Student-Chapter/pxl/apps/worker/internal/cas"
)

func TestNormalizePeerSite(t *testing.T) {
	valid := map[string]string{
		"":              "",
		"   ":           "",
		"none":          "",
		"OFF":           "",
		"PSUT-Lab-A":    "psut-lab-a",
		"room_301.lan":  "room_301.lan",
		"default":       "default",
		"a":             "a",
	}
	for raw, want := range valid {
		got, err := NormalizePeerSite(raw)
		if err != nil {
			t.Fatalf("NormalizePeerSite(%q) unexpected err: %v", raw, err)
		}
		if got != want {
			t.Fatalf("NormalizePeerSite(%q) = %q, want %q", raw, got, want)
		}
	}

	invalid := []string{
		"-bad-start",
		".bad-start",
		"lab a",
		"lab/a",
		"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", // 33 chars
	}
	for _, raw := range invalid {
		if got, err := NormalizePeerSite(raw); err == nil {
			t.Fatalf("NormalizePeerSite(%q) = %q, expected error", raw, got)
		}
	}
}

func TestValidatePeerURLBlocksSSRFAndCanonicalizes(t *testing.T) {
	valid := map[string]string{
		"http://192.168.1.24:8092":       "http://192.168.1.24:8092",
		"http://10.0.0.5:8092/":          "http://10.0.0.5:8092",
		"http://172.16.4.2:9000":         "http://172.16.4.2:9000",
		"http://127.0.0.1:8092":          "http://127.0.0.1:8092",
		"http://[::1]:8092":              "http://[::1]:8092",
		"http://[::ffff:10.0.0.1]:8092":  "http://10.0.0.1:8092",
		"http://[FD12:0000::0001]:8092":  "http://[fd12::1]:8092",
	}
	for raw, want := range valid {
		got, err := ValidatePeerURL(raw)
		if err != nil {
			t.Fatalf("expected valid peer URL %q, got %v", raw, err)
		}
		if got != want {
			t.Fatalf("canonical(%q) = %q, want %q", raw, got, want)
		}
	}

	invalid := []string{
		"http://169.254.169.254:8092",
		"http://[::ffff:169.254.169.254]:8092",
		"http://0.0.0.0:8092",
		"http://[fc::1]:8092",
		"http://[fd0::1]:8092",
		"https://arena.psutacm.com:8092",
		"http://8.8.8.8:8092",
		"http://192.168.1.24:80",
		"http://user:pass@192.168.1.24:8092",
		"http://192.168.1.24:8092/evil",
		"ftp://127.0.0.1:8092",
	}
	for _, u := range invalid {
		if _, err := ValidatePeerURL(u); err == nil {
			t.Fatalf("expected invalid peer URL %q to be rejected", u)
		}
	}
}

func TestPeerServerAndPoolFetchWithRotationSkewAndSHA256(t *testing.T) {
	srcStore, err := cas.Open(t.TempDir(), 64*1024*1024)
	if err != nil {
		t.Fatalf("open src cas: %v", err)
	}
	dstStore, err := cas.Open(t.TempDir(), 64*1024*1024)
	if err != nil {
		t.Fatalf("open dst cas: %v", err)
	}

	blobA := []byte("3\n10 20 30\n")
	hashA, err := srcStore.Put(blobA, "")
	if err != nil {
		t.Fatalf("put blobA: %v", err)
	}
	missingHash := cas.SHA256Hex([]byte("not-present-on-peer"))

	// Server still holds [tok-old, tok-older] while client already rotated to [tok-new, tok-old].
	srvTokens := &TokenRing{}
	srvTokens.Update("tok-old", "tok-older")
	srv := httptest.NewServer(NewServer(srcStore, srvTokens).Handler())
	defer srv.Close()

	// 1. Wrong token rejected
	badPool := NewPool("", &TokenRing{})
	badPool.Update([]string{srv.URL}, "wrong-token", "")
	fetched, rem := badPool.FetchMissing(context.Background(), dstStore, []string{hashA})
	if fetched != 0 || len(rem) != 1 {
		t.Fatalf("expected auth rejection, got fetched=%d rem=%v", fetched, rem)
	}

	// 2. Client with newer token retries automatically with previous-window token on 403 skew!
	skewPool := NewPool("", &TokenRing{})
	skewPool.Update([]string{srv.URL}, "tok-new", "tok-old")
	fetched, rem = skewPool.FetchMissing(context.Background(), dstStore, []string{hashA, missingHash})
	if fetched != 1 || len(rem) != 1 || rem[0] != missingHash {
		t.Fatalf("expected 1 fetched via previous-token retry + 1 remaining, got fetched=%d rem=%v", fetched, rem)
	}
	got, err := dstStore.Get(hashA)
	if err != nil || string(got) != string(blobA) {
		t.Fatalf("dstStore mismatch: %q err=%v", string(got), err)
	}

	// 3. TokenRing.Clear immediately blocks subsequent peer requests
	srvTokens.Clear()
	if srvTokens.Verify("tok-old") || srvTokens.Current() != "" {
		t.Fatal("expected TokenRing.Clear to revoke all cached tokens")
	}
}

func TestPeerPoolRejectsCorruptedBlob(t *testing.T) {
	dstStore, err := cas.Open(t.TempDir(), 64*1024*1024)
	if err != nil {
		t.Fatalf("open dst cas: %v", err)
	}
	wantHash := cas.SHA256Hex([]byte("legitimate testcase"))

	evilPeer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		_, _ = w.Write([]byte("corrupted-non-matching-frame-payload-0123456789abcdef"))
	}))
	defer evilPeer.Close()

	pool := NewPool("", &TokenRing{})
	pool.Update([]string{evilPeer.URL}, "tok-1", "")
	fetched, rem := pool.FetchMissing(context.Background(), dstStore, []string{wantHash})
	if fetched != 0 || len(rem) != 1 || dstStore.Has(wantHash) {
		t.Fatalf("expected corrupted peer payload to be rejected, fetched=%d rem=%v", fetched, rem)
	}
}

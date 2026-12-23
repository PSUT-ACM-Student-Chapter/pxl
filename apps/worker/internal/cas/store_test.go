package cas

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"encoding/hex"
	"testing"
)

func TestStorePutGetAndBatchUnpack(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	data := []byte("1 2 3\n4 5 6\n")
	h, err := store.Put(data, "")
	if err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if !store.Has(h) {
		t.Fatalf("expected Has(%s) == true", h)
	}
	got, err := store.Get(h)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatalf("Get mismatch: got %q err %v", got, err)
	}

	// Reject mismatched hash
	if _, err := store.Put([]byte("tampered"), h); err == nil {
		t.Fatal("expected hash mismatch error")
	}

	// Reject path traversal
	if _, err := store.ObjectPath("../../etc/passwd"); err == nil {
		t.Fatal("expected path traversal rejection")
	}

	// Build a gzipped binary batch matching Arena's 36-byte header format ([32B hash][4B BE uint32 len])
	b2 := []byte("hello world")
	h2 := SHA256Hex(b2)
	rawHash, _ := hex.DecodeString(h2)
	var frame bytes.Buffer
	frame.Write(rawHash)
	var lenBuf [4]byte
	binary.BigEndian.PutUint32(lenBuf[:], uint32(len(b2)))
	frame.Write(lenBuf[:])
	frame.Write(b2)

	var gz bytes.Buffer
	zw := gzip.NewWriter(&gz)
	_, _ = zw.Write(frame.Bytes())
	_ = zw.Close()

	n, err := store.UnpackBatch(gz.Bytes(), "gzip")
	if err != nil || n != 1 {
		t.Fatalf("UnpackBatch gzip failed: n=%d err=%v", n, err)
	}
	got2, err := store.Get(h2)
	if err != nil || !bytes.Equal(got2, b2) {
		t.Fatalf("batch Get mismatch: %q %v", got2, err)
	}

	// Verify uncompressed "none" encoding is accepted cleanly
	nNone, err := store.UnpackBatch(frame.Bytes(), "none")
	if err != nil || nNone != 1 {
		t.Fatalf("UnpackBatch none failed: n=%d err=%v", nNone, err)
	}
}

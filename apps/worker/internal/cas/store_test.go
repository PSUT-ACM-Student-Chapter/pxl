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

func TestEncodeHaveBitset(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir, 1024*1024)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	h0, _ := store.Put([]byte("blob-0"), "")
	h1 := SHA256Hex([]byte("blob-1-missing"))
	h2, _ := store.Put([]byte("blob-2"), "")
	h3 := SHA256Hex([]byte("blob-3-missing"))
	h4 := SHA256Hex([]byte("blob-4-missing"))
	h5 := SHA256Hex([]byte("blob-5-missing"))
	h6 := SHA256Hex([]byte("blob-6-missing"))
	h7 := SHA256Hex([]byte("blob-7-missing"))
	h8, _ := store.Put([]byte("blob-8"), "")

	ordered := []string{h0, h1, h2, h3, h4, h5, h6, h7, h8}
	bits, allPresent := store.EncodeHaveBitset(ordered)
	if allPresent {
		t.Fatal("expected allPresent=false when blobs are missing")
	}
	if len(bits) != 2 {
		t.Fatalf("expected 2 bitset bytes for 9 hashes, got %d", len(bits))
	}
	// Bit 0 (h0) + bit 2 (h2) => 0b00000101 = 5; bit 8 => byte[1] bit 0 => 1
	if bits[0] != 0x05 || bits[1] != 0x01 {
		t.Fatalf("unexpected bitset bytes: got [%#x, %#x], want [0x05, 0x01]", bits[0], bits[1])
	}

	// Only cached hashes -> allPresent=true
	bitsAll, allNow := store.EncodeHaveBitset([]string{h0, h2, h8})
	if !allNow || len(bitsAll) != 1 || bitsAll[0] != 0x07 {
		t.Fatalf("expected allPresent=true and [0x07], got all=%v bits=%x", allNow, bitsAll)
	}
}


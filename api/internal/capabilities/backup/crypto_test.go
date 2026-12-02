package backup

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"strings"
	"testing"
)

func testEncryptionKey(seed byte) []byte {
	key := make([]byte, MinEncryptionKeyBytes)
	for i := range key {
		key[i] = seed + byte(i)
	}
	return key
}

func TestEncryptDecryptStream_RoundTripSizes(t *testing.T) {
	t.Parallel()

	key := testEncryptionKey(0x10)
	cases := []struct {
		name string
		size int
	}{
		{name: "empty", size: 0},
		{name: "small", size: 42},
		{name: "exact_chunk_boundary", size: DefaultChunkSize},
		{name: "chunk_boundary_plus_one", size: DefaultChunkSize + 1},
		{name: "two_exact_chunks", size: 2 * DefaultChunkSize},
		{name: "multi_chunk_200kib", size: 200 * 1024},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			plaintext := make([]byte, tc.size)
			if tc.size > 0 {
				if _, err := rand.Read(plaintext); err != nil {
					t.Fatalf("generate plaintext: %v", err)
				}
			}

			var encrypted bytes.Buffer
			written, digest, err := EncryptStream(&encrypted, bytes.NewReader(plaintext), key)
			if err != nil {
				t.Fatalf("EncryptStream failed: %v", err)
			}
			if written != int64(encrypted.Len()) {
				t.Fatalf("written = %d, want %d", written, encrypted.Len())
			}

			wantSum := sha256.Sum256(encrypted.Bytes())
			if digest != hex.EncodeToString(wantSum[:]) {
				t.Fatalf("ciphertext sha256 = %s, want %s", digest, hex.EncodeToString(wantSum[:]))
			}

			var decrypted bytes.Buffer
			decWritten, err := DecryptStream(&decrypted, bytes.NewReader(encrypted.Bytes()), key)
			if err != nil {
				t.Fatalf("DecryptStream failed: %v", err)
			}
			if decWritten != int64(len(plaintext)) {
				t.Fatalf("decrypted written = %d, want %d", decWritten, len(plaintext))
			}
			if !bytes.Equal(decrypted.Bytes(), plaintext) {
				t.Fatalf("decrypted plaintext mismatch (got %d bytes, want %d bytes)", decrypted.Len(), len(plaintext))
			}
		})
	}
}

func TestDecryptStream_WrongKeyFails(t *testing.T) {
	t.Parallel()

	key1 := testEncryptionKey(0x11)
	key2 := testEncryptionKey(0x22)
	plaintext := []byte("confidential zmail backup payload")

	var encrypted bytes.Buffer
	if _, _, err := EncryptStream(&encrypted, bytes.NewReader(plaintext), key1); err != nil {
		t.Fatalf("EncryptStream: %v", err)
	}

	var decrypted bytes.Buffer
	_, err := DecryptStream(&decrypted, bytes.NewReader(encrypted.Bytes()), key2)
	if !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("expected ErrDecryptFailed, got %v", err)
	}
	if strings.Contains(err.Error(), string(key1)) || strings.Contains(err.Error(), string(key2)) {
		t.Fatalf("error message leaked key material: %v", err)
	}
}

func TestDecryptStream_SingleBitFlipsFail(t *testing.T) {
	t.Parallel()

	key := testEncryptionKey(0x33)
	plaintext := bytes.Repeat([]byte("zmail-secret-block-"), 4000) // > 1 chunk

	var encrypted bytes.Buffer
	if _, _, err := EncryptStream(&encrypted, bytes.NewReader(plaintext), key); err != nil {
		t.Fatalf("EncryptStream: %v", err)
	}
	raw := encrypted.Bytes()

	flipPositions := []struct {
		name string
		pos  int
	}{
		{name: "header_magic", pos: 0},
		{name: "header_version", pos: 4},
		{name: "header_salt", pos: 10},
		{name: "header_chunk_size_msb", pos: 38},
		{name: "header_chunk_size_byte39", pos: 39},
		{name: "header_chunk_size_byte40", pos: 40},
		{name: "header_base_nonce", pos: 45},
		{name: "first_chunk_body", pos: streamHdrSize + 4 + 100},
		{name: "final_chunk_tag", pos: len(raw) - 1},
	}

	for _, tc := range flipPositions {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			tampered := append([]byte(nil), raw...)
			tampered[tc.pos] ^= 0x01

			var decrypted bytes.Buffer
			_, err := DecryptStream(&decrypted, bytes.NewReader(tampered), key)
			if err == nil {
				t.Fatalf("expected error for bit flip at %s (pos %d), got nil", tc.name, tc.pos)
			}
		})
	}

	t.Run("header_chunk_size_overwritten_to_max", func(t *testing.T) {
		t.Parallel()

		tampered := append([]byte(nil), raw...)
		binary.BigEndian.PutUint32(tampered[37:41], uint32(MaxChunkSize))

		var decrypted bytes.Buffer
		_, err := DecryptStream(&decrypted, bytes.NewReader(tampered), key)
		if !errors.Is(err, ErrDecryptFailed) {
			t.Fatalf("expected ErrDecryptFailed when chunkSize overwritten to MaxChunkSize, got %v", err)
		}
	})
}

func TestDecryptStream_TruncatedStreamFails(t *testing.T) {
	t.Parallel()

	key := testEncryptionKey(0x44)
	plaintext := make([]byte, DefaultChunkSize+512)
	if _, err := rand.Read(plaintext); err != nil {
		t.Fatalf("rand.Read: %v", err)
	}

	var encrypted bytes.Buffer
	if _, _, err := EncryptStream(&encrypted, bytes.NewReader(plaintext), key); err != nil {
		t.Fatalf("EncryptStream: %v", err)
	}
	raw := encrypted.Bytes()

	// Exact end of chunk 0: header (53) + len (4) + chunk0 ciphertext (DefaultChunkSize + 16).
	endOfChunk0 := streamHdrSize + 4 + DefaultChunkSize + 16

	truncations := []struct {
		name int
		cut  int
	}{
		{name: 0, cut: 0},
		{name: 1, cut: 10},
		{name: 2, cut: streamHdrSize},
		{name: 3, cut: streamHdrSize + 2},
		{name: 4, cut: streamHdrSize + 4 + 100},
		{name: 5, cut: endOfChunk0},
		{name: 6, cut: len(raw) - 1},
	}

	for _, tc := range truncations {
		var decrypted bytes.Buffer
		_, err := DecryptStream(&decrypted, bytes.NewReader(raw[:tc.cut]), key)
		if err == nil {
			t.Fatalf("truncation cut=%d succeeded, expected error", tc.cut)
		}
	}
}

func TestDecryptStream_TrailingGarbageFails(t *testing.T) {
	t.Parallel()

	key := testEncryptionKey(0x55)
	plaintext := []byte("valid backup content")

	var encrypted bytes.Buffer
	if _, _, err := EncryptStream(&encrypted, bytes.NewReader(plaintext), key); err != nil {
		t.Fatalf("EncryptStream: %v", err)
	}

	withGarbage := append(append([]byte(nil), encrypted.Bytes()...), 0xDE, 0xAD)

	var decrypted bytes.Buffer
	_, err := DecryptStream(&decrypted, bytes.NewReader(withGarbage), key)
	if !errors.Is(err, ErrTrailingData) {
		t.Fatalf("expected ErrTrailingData, got %v", err)
	}
}

func TestEncryptDecryptStream_ShortKeyRejected(t *testing.T) {
	t.Parallel()

	shortKey := make([]byte, MinEncryptionKeyBytes-1)
	var out bytes.Buffer

	if _, _, err := EncryptStream(&out, bytes.NewReader([]byte("data")), shortKey); !errors.Is(err, ErrInvalidEncryptionKey) {
		t.Fatalf("EncryptStream short key: got %v, want ErrInvalidEncryptionKey", err)
	}
	if _, err := DecryptStream(&out, bytes.NewReader([]byte("data")), shortKey); !errors.Is(err, ErrInvalidEncryptionKey) {
		t.Fatalf("DecryptStream short key: got %v, want ErrInvalidEncryptionKey", err)
	}
}

func TestEncryptStream_CiphertextDoesNotContainPlaintext(t *testing.T) {
	t.Parallel()

	key := testEncryptionKey(0x66)
	secretPhrase := []byte("SUPER-SECRET-ZMAIL-CUSTOMER-EMAIL-CONTENT-9876543210")

	var encrypted bytes.Buffer
	if _, _, err := EncryptStream(&encrypted, bytes.NewReader(secretPhrase), key); err != nil {
		t.Fatalf("EncryptStream: %v", err)
	}

	if bytes.Contains(encrypted.Bytes(), secretPhrase) {
		t.Fatal("ciphertext must not contain plaintext")
	}
}

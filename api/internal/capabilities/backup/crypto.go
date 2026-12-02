package backup

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
)

const (
	// EncryptionAlgorithm identifies the authenticated streaming cipher format.
	EncryptionAlgorithm = "aes-256-gcm"
	// FormatVersion is the current backup bundle and stream encryption version.
	FormatVersion = 1
	// DefaultChunkSize is the plaintext chunk size used when encrypting streams.
	DefaultChunkSize = 64 * 1024
	// MaxChunkSize bounds the maximum chunk size accepted during decryption.
	MaxChunkSize = 4 * 1024 * 1024
	// MinEncryptionKeyBytes is the minimum required length for master keys.
	MinEncryptionKeyBytes = 32
)

const (
	streamMagic     = "ZMBK\x01"
	streamHKDFInfo  = "zmail-offsite-backup-aes256gcm-v1"
	streamSaltSize  = 32
	streamNonceSize = 12
	streamKeySize   = 32
	streamHdrSize   = len(streamMagic) + streamSaltSize + 4 + streamNonceSize
)

var (
	// ErrInvalidEncryptionKey indicates the encryption key is shorter than MinEncryptionKeyBytes.
	ErrInvalidEncryptionKey = errors.New("backup: encryption key must be at least 32 bytes")
	// ErrInvalidStreamHeader indicates a missing, malformed, or unsupported encrypted stream header.
	ErrInvalidStreamHeader = errors.New("backup: invalid encrypted stream header")
	// ErrDecryptFailed indicates authenticated decryption failed (wrong key or tampered data).
	ErrDecryptFailed = errors.New("backup: authenticated decryption failed")
	// ErrTruncatedStream indicates the encrypted stream ended before the authenticated final chunk.
	ErrTruncatedStream = errors.New("backup: encrypted stream is truncated")
	// ErrTrailingData indicates unexpected bytes appeared after the authenticated final chunk.
	ErrTrailingData = errors.New("backup: unexpected trailing data after final encrypted chunk")
)

type countingWriter struct {
	w io.Writer
	n int64
}

func (cw *countingWriter) Write(p []byte) (int, error) {
	n, err := cw.w.Write(p)
	cw.n += int64(n)
	return n, err
}

// EncryptStream encrypts src to dst using streaming chunked AES-256-GCM with HKDF-SHA256
// per-stream key derivation. It returns the total ciphertext bytes written and the hex-encoded
// SHA-256 digest of the complete ciphertext stream (including header).
func EncryptStream(dst io.Writer, src io.Reader, key []byte) (written int64, ciphertextSHA256 string, err error) {
	if dst == nil {
		return 0, "", errors.New("backup: destination writer is nil")
	}
	if src == nil {
		return 0, "", errors.New("backup: source reader is nil")
	}
	if len(key) < MinEncryptionKeyBytes {
		return 0, "", ErrInvalidEncryptionKey
	}

	var salt [streamSaltSize]byte
	if _, err = io.ReadFull(rand.Reader, salt[:]); err != nil {
		return 0, "", fmt.Errorf("backup: generate stream salt: %w", err)
	}

	var baseNonce [streamNonceSize]byte
	if _, err = io.ReadFull(rand.Reader, baseNonce[:]); err != nil {
		return 0, "", fmt.Errorf("backup: generate stream nonce: %w", err)
	}

	streamKey, err := hkdf.Key(sha256.New, key, salt[:], streamHKDFInfo, streamKeySize)
	if err != nil {
		return 0, "", fmt.Errorf("backup: derive stream key: %w", err)
	}
	defer clear(streamKey)

	block, err := aes.NewCipher(streamKey)
	if err != nil {
		return 0, "", fmt.Errorf("backup: init cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return 0, "", fmt.Errorf("backup: init gcm: %w", err)
	}

	hasher := sha256.New()
	cw := &countingWriter{w: io.MultiWriter(dst, hasher)}

	var header [streamHdrSize]byte
	copy(header[0:5], streamMagic)
	copy(header[5:37], salt[:])
	binary.BigEndian.PutUint32(header[37:41], uint32(DefaultChunkSize))
	copy(header[41:53], baseNonce[:])

	if _, err := cw.Write(header[:]); err != nil {
		return cw.n, "", fmt.Errorf("backup: write stream header: %w", err)
	}

	// Read with 1-byte lookahead so exact chunk-size boundaries emit a single final chunk
	// and empty streams still emit one authenticated empty final chunk.
	buf := make([]byte, DefaultChunkSize+1)
	ctBuf := make([]byte, 0, DefaultChunkSize+aead.Overhead())
	var lenBuf [4]byte

	buffered := 0
	var chunkIndex uint64

	for {
		n, readErr := io.ReadFull(src, buf[buffered:])
		total := buffered + n

		var finalChunk bool
		switch {
		case readErr == nil:
			finalChunk = false
		case errors.Is(readErr, io.EOF), errors.Is(readErr, io.ErrUnexpectedEOF):
			finalChunk = true
		default:
			return cw.n, "", fmt.Errorf("backup: read plaintext stream: %w", readErr)
		}

		var plaintext []byte
		if finalChunk {
			plaintext = buf[:total]
		} else {
			plaintext = buf[:DefaultChunkSize]
		}

		nonce := deriveChunkNonce(baseNonce[:], chunkIndex)
		aad := buildChunkAAD(header, chunkIndex, finalChunk)
		ciphertext := aead.Seal(ctBuf[:0], nonce[:], plaintext, aad[:])

		binary.BigEndian.PutUint32(lenBuf[:], uint32(len(ciphertext)))
		if _, err := cw.Write(lenBuf[:]); err != nil {
			return cw.n, "", fmt.Errorf("backup: write chunk length: %w", err)
		}
		if _, err := cw.Write(ciphertext); err != nil {
			return cw.n, "", fmt.Errorf("backup: write encrypted chunk: %w", err)
		}

		if finalChunk {
			break
		}

		if chunkIndex == math.MaxUint64 {
			return cw.n, "", errors.New("backup: stream chunk index overflow")
		}
		chunkIndex++

		// Carry the single lookahead byte to the start of the next chunk.
		buf[0] = buf[DefaultChunkSize]
		buffered = 1
	}

	return cw.n, hex.EncodeToString(hasher.Sum(nil)), nil
}

// DecryptStream decrypts an EncryptStream-formatted stream from src into dst.
// It rejects wrong keys, corrupted headers/ciphertexts/tags, truncated streams,
// and any trailing bytes after the authenticated final chunk.
func DecryptStream(dst io.Writer, src io.Reader, key []byte) (written int64, err error) {
	if dst == nil {
		return 0, errors.New("backup: destination writer is nil")
	}
	if src == nil {
		return 0, errors.New("backup: source reader is nil")
	}
	if len(key) < MinEncryptionKeyBytes {
		return 0, ErrInvalidEncryptionKey
	}

	var header [streamHdrSize]byte
	if _, err = io.ReadFull(src, header[:]); err != nil {
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			return 0, fmt.Errorf("%w: incomplete header", ErrInvalidStreamHeader)
		}
		return 0, fmt.Errorf("backup: read stream header: %w", err)
	}

	if string(header[0:5]) != streamMagic {
		return 0, fmt.Errorf("%w: unrecognized magic or version", ErrInvalidStreamHeader)
	}

	salt := header[5:37]
	chunkSize := binary.BigEndian.Uint32(header[37:41])
	baseNonce := header[41:53]

	if chunkSize == 0 || chunkSize > MaxChunkSize {
		return 0, fmt.Errorf("%w: chunk size %d out of bounds", ErrInvalidStreamHeader, chunkSize)
	}

	streamKey, err := hkdf.Key(sha256.New, key, salt, streamHKDFInfo, streamKeySize)
	if err != nil {
		return 0, fmt.Errorf("backup: derive stream key: %w", err)
	}
	defer clear(streamKey)

	block, err := aes.NewCipher(streamKey)
	if err != nil {
		return 0, fmt.Errorf("backup: init cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return 0, fmt.Errorf("backup: init gcm: %w", err)
	}

	overhead := uint32(aead.Overhead())
	maxCiphertextLen := chunkSize + overhead

	ctBuf := make([]byte, maxCiphertextLen)
	ptBuf := make([]byte, 0, chunkSize)
	var lenBuf [4]byte

	var chunkIndex uint64
	for {
		if _, err := io.ReadFull(src, lenBuf[:]); err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				return written, ErrTruncatedStream
			}
			return written, fmt.Errorf("backup: read chunk length: %w", err)
		}

		ctLen := binary.BigEndian.Uint32(lenBuf[:])
		if ctLen < overhead || ctLen > maxCiphertextLen {
			return written, fmt.Errorf("%w: invalid chunk ciphertext length %d", ErrDecryptFailed, ctLen)
		}

		ciphertext := ctBuf[:ctLen]
		if _, err := io.ReadFull(src, ciphertext); err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				return written, ErrTruncatedStream
			}
			return written, fmt.Errorf("backup: read encrypted chunk: %w", err)
		}

		nonce := deriveChunkNonce(baseNonce, chunkIndex)

		// Try the most likely flag first based on chunk size, falling back to the other flag.
		// GCM authenticates the header and flag in AAD, so at most one flag can succeed.
		firstFlag := ctLen < maxCiphertextLen
		plaintext, matchedFinal, ok := openChunk(aead, ptBuf[:0], header, nonce[:], ciphertext, chunkIndex, firstFlag)
		if !ok {
			return written, ErrDecryptFailed
		}

		if len(plaintext) > 0 {
			n, err := dst.Write(plaintext)
			written += int64(n)
			if err != nil {
				return written, fmt.Errorf("backup: write decrypted plaintext: %w", err)
			}
		}

		if matchedFinal {
			var extra [1]byte
			n, err := io.ReadFull(src, extra[:])
			if n > 0 || err == nil {
				return written, ErrTrailingData
			}
			if !errors.Is(err, io.EOF) {
				return written, fmt.Errorf("backup: verify end of stream: %w", err)
			}
			return written, nil
		}

		if chunkIndex == math.MaxUint64 {
			return written, errors.New("backup: stream chunk index overflow")
		}
		chunkIndex++
	}
}

func openChunk(
	aead cipher.AEAD,
	dst []byte,
	header [streamHdrSize]byte,
	nonce []byte,
	ciphertext []byte,
	index uint64,
	tryFinalFirst bool,
) ([]byte, bool, bool) {
	flags := [2]bool{tryFinalFirst, !tryFinalFirst}
	for _, isFinal := range flags {
		aad := buildChunkAAD(header, index, isFinal)
		plaintext, err := aead.Open(dst, nonce, ciphertext, aad[:])
		if err == nil {
			return plaintext, isFinal, true
		}
	}
	return nil, false, false
}

func deriveChunkNonce(baseNonce []byte, index uint64) [streamNonceSize]byte {
	var nonce [streamNonceSize]byte
	copy(nonce[:], baseNonce)
	var idxBytes [8]byte
	binary.BigEndian.PutUint64(idxBytes[:], index)
	for i := 0; i < 8; i++ {
		nonce[4+i] ^= idxBytes[i]
	}
	return nonce
}

func buildChunkAAD(header [streamHdrSize]byte, index uint64, final bool) [streamHdrSize + 9]byte {
	var aad [streamHdrSize + 9]byte
	copy(aad[0:streamHdrSize], header[:])
	binary.BigEndian.PutUint64(aad[streamHdrSize:streamHdrSize+8], index)
	if final {
		aad[streamHdrSize+8] = 1
	}
	return aad
}

func encryptFile(srcPath string, dstPath string, key []byte) (int64, string, error) {
	srcFile, err := os.Open(srcPath)
	if err != nil {
		return 0, "", fmt.Errorf("backup: open bundle for encryption: %w", err)
	}
	defer func() { _ = srcFile.Close() }()

	dstFile, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, "", fmt.Errorf("backup: create encrypted bundle file: %w", err)
	}

	written, digest, encErr := EncryptStream(dstFile, srcFile, key)
	closeErr := dstFile.Close()
	if encErr != nil {
		return 0, "", encErr
	}
	if closeErr != nil {
		return 0, "", fmt.Errorf("backup: close encrypted bundle file: %w", closeErr)
	}
	return written, digest, nil
}

func decryptFile(srcPath string, dstPath string, key []byte) error {
	srcFile, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("backup: open encrypted bundle: %w", err)
	}
	defer func() { _ = srcFile.Close() }()

	dstFile, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return fmt.Errorf("backup: create decrypted bundle file: %w", err)
	}

	_, decErr := DecryptStream(dstFile, srcFile, key)
	closeErr := dstFile.Close()
	if decErr != nil {
		return decErr
	}
	if closeErr != nil {
		return fmt.Errorf("backup: close decrypted bundle file: %w", closeErr)
	}
	return nil
}

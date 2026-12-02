package backup

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"os"
	"strings"
)

type sanitizedError struct {
	msg       string
	sentinels []error
}

func (e *sanitizedError) Error() string   { return e.msg }
func (e *sanitizedError) Unwrap() []error { return e.sentinels }

func (m *Manager) redactKeyMaterial(msg string) string {
	if len(m.encryptionKey) == 0 {
		return msg
	}
	redactions := []string{
		string(m.encryptionKey),
		hex.EncodeToString(m.encryptionKey),
		base64.StdEncoding.EncodeToString(m.encryptionKey),
		base64.RawStdEncoding.EncodeToString(m.encryptionKey),
		base64.URLEncoding.EncodeToString(m.encryptionKey),
		base64.RawURLEncoding.EncodeToString(m.encryptionKey),
	}
	for _, secret := range redactions {
		if secret != "" {
			msg = strings.ReplaceAll(msg, secret, "[REDACTED]")
		}
	}
	return msg
}

func (m *Manager) sanitizeError(err error) string {
	if err == nil {
		return ""
	}
	msg := m.redactKeyMaterial(err.Error())
	if len(msg) > maxErrorSummaryBytes {
		msg = msg[:maxErrorSummaryBytes]
	}
	return msg
}

func (m *Manager) wrapSanitizedError(err error) error {
	if err == nil {
		return nil
	}
	candidates := []error{
		context.Canceled,
		context.DeadlineExceeded,
		os.ErrNotExist,
		ErrBackupNotFound,
		ErrInvalidBackupID,
		ErrTargetDatabaseNotEmpty,
		ErrBackupInProgress,
		ErrInvalidEncryptionKey,
		ErrInvalidStreamHeader,
		ErrDecryptFailed,
		ErrTruncatedStream,
		ErrTrailingData,
		ErrUnsafeArchivePath,
		ErrUnsupportedArchiveEntry,
		ErrChecksumMismatch,
		ErrInvalidManifest,
		ErrManifestTooLarge,
		ErrInvalidRetentionPolicy,
	}
	var matched []error
	for _, sentinel := range candidates {
		if errors.Is(err, sentinel) {
			matched = append(matched, sentinel)
		}
	}
	return &sanitizedError{
		msg:       m.redactKeyMaterial(err.Error()),
		sentinels: matched,
	}
}

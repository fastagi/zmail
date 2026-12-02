package operator

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

type stubBackupReader struct {
	latest        *backupcap.RunRecord
	latestSuccess *backupcap.RunRecord
	recent        []backupcap.RunRecord
	err           error
}

func (s *stubBackupReader) LatestRun(context.Context) (*backupcap.RunRecord, error) {
	if s.err != nil {
		return nil, s.err
	}
	return s.latest, nil
}

func (s *stubBackupReader) LatestSuccessfulRun(context.Context) (*backupcap.RunRecord, error) {
	if s.err != nil {
		return nil, s.err
	}
	return s.latestSuccess, nil
}

func (s *stubBackupReader) ListRecentRuns(context.Context, int) ([]backupcap.RunRecord, error) {
	if s.err != nil {
		return nil, s.err
	}
	return s.recent, nil
}

func TestBackupsStatusHealthyAndRedactsSecrets(t *testing.T) {
	f := newFixture(t)
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	completed := now.Add(-2 * time.Hour)
	run := backupcap.RunRecord{
		ID:               7,
		BackupID:         "20261202T100000Z-abc12345",
		Status:           "succeeded",
		Trigger:          "scheduled",
		StorageKey:       "zmail-backups/backups/20261202T100000Z-abc12345/bundle.tar.gz.enc",
		Encryption:       backupcap.EncryptionAlgorithm,
		SizeBytes:        1048576,
		DatabaseBytes:    900000,
		AttachmentsBytes: 148576,
		AttachmentCount:  3,
		CiphertextSHA256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		PrunedCount:      1,
		StartedAt:        completed.Add(-15 * time.Second),
		CompletedAt:      completed,
		DurationMS:       15000,
	}

	f.handler.cfg.Backup = config.BackupConfig{
		Enabled:          true,
		Endpoint:         "https://s3.example.com",
		Region:           "auto",
		Bucket:           "zmail-prod-backups",
		Prefix:           "zmail-backups",
		AccessKeyID:      "LEAK_TEST_ACCESS_KEY_ID",
		SecretAccessKey:  "LEAK_TEST_SECRET_ACCESS_KEY",
		EncryptionKey:    "LEAK_TEST_ENCRYPTION_KEY_32_CHARS_LONG",
		RetentionDaily:   7,
		RetentionWeekly:  4,
		ScheduleInterval: 24 * time.Hour,
	}
	f.handler.backups = &stubBackupReader{
		latest:        &run,
		latestSuccess: &run,
		recent:        []backupcap.RunRecord{run},
	}
	f.handler.now = func() time.Time { return now }
	f.engine.GET("/v1/operator/backups", f.handler.requireOperator, f.handler.Backups)

	recorder := f.do(t, call{method: http.MethodGet, path: "/v1/operator/backups", cookie: testCredential})
	require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())

	rawBody := recorder.Body.String()
	assert.NotContains(t, rawBody, "LEAK_TEST_ACCESS_KEY_ID")
	assert.NotContains(t, rawBody, "LEAK_TEST_SECRET_ACCESS_KEY")
	assert.NotContains(t, rawBody, "LEAK_TEST_ENCRYPTION_KEY_32_CHARS_LONG")

	var body struct {
		Data backupsStatusResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	assert.True(t, body.Data.Enabled)
	assert.Equal(t, backupcap.StatusHealthy, body.Data.Status)
	assert.Equal(t, "s3.example.com", body.Data.Storage.EndpointHost)
	assert.Equal(t, "zmail-prod-backups", body.Data.Storage.Bucket)
	assert.Equal(t, 7, body.Data.Retention.Daily)
	assert.Equal(t, 4, body.Data.Retention.Weekly)
	require.NotNil(t, body.Data.LatestRun)
	assert.Equal(t, run.BackupID, body.Data.LatestRun.BackupID)
	require.NotNil(t, body.Data.LatestSuccessfulAt)
	assert.True(t, completed.Equal(*body.Data.LatestSuccessfulAt))
	require.Len(t, body.Data.RecentRuns, 1)
}

func TestBackupsStatusDisabledAndFailing(t *testing.T) {
	f := newFixture(t)
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	f.handler.now = func() time.Time { return now }
	f.handler.backups = &stubBackupReader{}
	f.engine.GET("/v1/operator/backups", f.handler.Backups)

	// Disabled default
	recorder := f.do(t, call{method: http.MethodGet, path: "/v1/operator/backups"})
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"status":"disabled"`)
	assert.Contains(t, recorder.Body.String(), `"recent_runs":[]`)

	// Failing latest run
	failed := backupcap.RunRecord{
		ID:           9,
		BackupID:     "20261202T110000Z-fail0001",
		Status:       "failed",
		Trigger:      "scheduled",
		ErrorSummary: "s3 put timeout",
		StartedAt:    now.Add(-time.Hour),
		CompletedAt:  now.Add(-59 * time.Minute),
	}
	f.handler.cfg.Backup = config.BackupConfig{
		Enabled:          true,
		ScheduleInterval: 24 * time.Hour,
		RetentionDaily:   7,
		RetentionWeekly:  4,
	}
	f.handler.backups = &stubBackupReader{
		latest: &failed,
		recent: []backupcap.RunRecord{failed},
	}

	recorder = f.do(t, call{method: http.MethodGet, path: "/v1/operator/backups"})
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"status":"failing"`)
	assert.Contains(t, recorder.Body.String(), `"error_summary":"s3 put timeout"`)
}

func TestBackupsStatusDatabaseUnavailable(t *testing.T) {
	f := newFixture(t)
	f.handler.backups = &stubBackupReader{err: errors.New("connection refused")}
	f.engine.GET("/v1/operator/backups", f.handler.Backups)

	recorder := f.do(t, call{method: http.MethodGet, path: "/v1/operator/backups"})
	require.Equal(t, http.StatusServiceUnavailable, recorder.Code)
}

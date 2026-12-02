package operatorcommands

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
)

func TestParseBackupRunArgs(t *testing.T) {
	parsed, err := parseBackupRunArgs(nil)
	require.NoError(t, err)
	assert.Equal(t, backupcap.TriggerManual, parsed.trigger)
	assert.Empty(t, parsed.attachmentsDir)
	assert.False(t, parsed.jsonOutput)

	parsed, err = parseBackupRunArgs([]string{"--trigger=scheduled", "--attachments-dir", "/var/zmail/objects", "--json"})
	require.NoError(t, err)
	assert.Equal(t, backupcap.TriggerScheduled, parsed.trigger)
	assert.Equal(t, "/var/zmail/objects", parsed.attachmentsDir)
	assert.True(t, parsed.jsonOutput)

	_, err = parseBackupRunArgs([]string{"--trigger=bogus"})
	require.Error(t, err)

	_, err = parseBackupRunArgs([]string{"--trigger=manual", "--trigger=scheduled"})
	require.Error(t, err)

	_, err = parseBackupRunArgs([]string{"--unknown"})
	require.Error(t, err)

	_, err = parseBackupRunArgs([]string{"positional"})
	require.Error(t, err)

	_, err = parseBackupRunArgs([]string{"--json=true"})
	require.Error(t, err)
}

func TestParseBackupWorkArgs(t *testing.T) {
	parsed, err := parseBackupWorkArgs(nil)
	require.NoError(t, err)
	assert.False(t, parsed.intervalSet)
	assert.False(t, parsed.once)

	parsed, err = parseBackupWorkArgs([]string{"--interval=6h", "--once", "--attachments-dir=/data/attachments"})
	require.NoError(t, err)
	assert.True(t, parsed.intervalSet)
	assert.Equal(t, 6*time.Hour, parsed.interval)
	assert.True(t, parsed.once)
	assert.Equal(t, "/data/attachments", parsed.attachmentsDir)

	_, err = parseBackupWorkArgs([]string{"--interval=0s"})
	require.Error(t, err)

	_, err = parseBackupWorkArgs([]string{"--interval=not-a-duration"})
	require.Error(t, err)

	_, err = parseBackupWorkArgs([]string{"--once=true"})
	require.Error(t, err)

	_, err = parseBackupWorkArgs([]string{"--bad-flag"})
	require.Error(t, err)
}

func TestParseBackupListArgs(t *testing.T) {
	parsed, err := parseBackupListArgs(nil)
	require.NoError(t, err)
	assert.False(t, parsed.jsonOutput)

	parsed, err = parseBackupListArgs([]string{"--json"})
	require.NoError(t, err)
	assert.True(t, parsed.jsonOutput)

	_, err = parseBackupListArgs([]string{"--json", "--json"})
	require.Error(t, err)

	_, err = parseBackupListArgs([]string{"--unknown"})
	require.Error(t, err)

	_, err = parseBackupListArgs([]string{"extra"})
	require.Error(t, err)
}

func TestParseBackupRestoreArgsAndSafetyGuard(t *testing.T) {
	parsed, err := parseBackupRestoreArgs(nil)
	require.NoError(t, err)
	assert.Equal(t, "latest", parsed.backupID)
	assert.False(t, parsed.force)
	assert.False(t, parsed.verifyOnly)
	assert.False(t, parsed.jsonOutput)

	parsed, err = parseBackupRestoreArgs([]string{
		"--backup-id=20260102T030405Z-deadbeef",
		"--verify-only",
		"--attachments-dir", "/tmp/restore",
		"--json",
	})
	require.NoError(t, err)
	assert.Equal(t, "20260102T030405Z-deadbeef", parsed.backupID)
	assert.True(t, parsed.verifyOnly)
	assert.False(t, parsed.force)
	assert.Equal(t, "/tmp/restore", parsed.attachmentsDir)
	assert.True(t, parsed.jsonOutput)

	parsed, err = parseBackupRestoreArgs([]string{"--force"})
	require.NoError(t, err)
	assert.True(t, parsed.force)
	assert.False(t, parsed.verifyOnly)

	_, err = parseBackupRestoreArgs([]string{"--backup-id="})
	require.Error(t, err)

	_, err = parseBackupRestoreArgs([]string{"--force=true"})
	require.Error(t, err)

	_, err = parseBackupRestoreArgs([]string{"--verify-only=1"})
	require.Error(t, err)

	_, err = parseBackupRestoreArgs([]string{"--unknown"})
	require.Error(t, err)

	// Mutually exclusive flags must be rejected.
	_, err = parseBackupRestoreArgs([]string{"--verify-only", "--force"})
	require.Error(t, err)
	assert.ErrorIs(t, err, errBackupRestoreConflictingFlags)
}

func TestBackupWorkLogsSanitizedErrorSummary(t *testing.T) {
	var logBuf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logBuf, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })

	secret := "raw-secret-never-logged-0123456789abcdef"
	runner := &stubBackupRunner{
		err:          errors.New("raw error containing " + secret),
		errorSummary: "sanitized failure summary",
	}

	_, err := runBackupWorker(
		context.Background(),
		runner,
		nil,
		time.Hour,
		true,
		"",
		func() time.Time { return time.Date(2026, 2, 1, 12, 0, 0, 0, time.UTC) },
		nil,
	)
	require.Error(t, err)
	assert.Contains(t, logBuf.String(), "sanitized failure summary")
	assert.NotContains(t, logBuf.String(), secret)
}

type stubBackupRunner struct {
	runs         []backupcap.BackupOptions
	err          error
	errorSummary string
}

func (s *stubBackupRunner) Backup(_ context.Context, opts backupcap.BackupOptions) (backupcap.RunRecord, error) {
	s.runs = append(s.runs, opts)
	if s.err != nil {
		return backupcap.RunRecord{
			BackupID:     "failed-1",
			Status:       backupcap.RunStatusFailed,
			ErrorSummary: s.errorSummary,
		}, s.err
	}
	return backupcap.RunRecord{
		BackupID: "20260102T030405Z-aabbccdd",
		Status:   backupcap.RunStatusSucceeded,
		Trigger:  opts.Trigger,
	}, nil
}

type stubBackupHistory struct {
	latest *backupcap.RunRecord
	err    error
}

func (s *stubBackupHistory) LatestSuccessfulRun(_ context.Context) (*backupcap.RunRecord, error) {
	return s.latest, s.err
}

func TestBackupWorkInitialDelayAndScheduling(t *testing.T) {
	now := time.Date(2026, 2, 1, 12, 0, 0, 0, time.UTC)
	interval := 24 * time.Hour

	// Never run -> run immediately.
	assert.Equal(t, time.Duration(0), backupWorkInitialDelay(nil, interval, now))

	// Overdue -> run immediately.
	overdue := &backupcap.RunRecord{CompletedAt: now.Add(-25 * time.Hour)}
	assert.Equal(t, time.Duration(0), backupWorkInitialDelay(overdue, interval, now))

	// Recent success -> sleep remaining window.
	recent := &backupcap.RunRecord{CompletedAt: now.Add(-6 * time.Hour)}
	assert.Equal(t, 18*time.Hour, backupWorkInitialDelay(recent, interval, now))

	// --once executes immediately once and exits.
	runner := &stubBackupRunner{}
	completed, err := runBackupWorker(
		context.Background(),
		runner,
		&stubBackupHistory{latest: recent},
		interval,
		true,
		"/tmp/att",
		func() time.Time { return now },
		nil,
	)
	require.NoError(t, err)
	assert.Equal(t, 1, completed)
	require.Len(t, runner.runs, 1)
	assert.Equal(t, backupcap.TriggerScheduled, runner.runs[0].Trigger)
	assert.Equal(t, "/tmp/att", runner.runs[0].AttachmentsDir)

	// Continuous mode with recent backup sleeps initial delay, runs once, then stops on canceled wait.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	runner2 := &stubBackupRunner{}
	var waited []time.Duration
	completed, err = runBackupWorker(
		ctx,
		runner2,
		&stubBackupHistory{latest: recent},
		interval,
		false,
		"",
		func() time.Time { return now },
		func(_ context.Context, d time.Duration) error {
			waited = append(waited, d)
			if len(waited) >= 2 {
				cancel()
				return context.Canceled
			}
			return nil
		},
	)
	assert.True(t, errors.Is(err, context.Canceled))
	assert.Equal(t, 1, completed)
	assert.Equal(t, []time.Duration{18 * time.Hour, 24 * time.Hour}, waited)
}

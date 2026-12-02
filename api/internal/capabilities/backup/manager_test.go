package backup

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

type memoryStore struct {
	mu      sync.Mutex
	objects map[string]memoryObject
}

type memoryObject struct {
	data         []byte
	contentType  string
	lastModified time.Time
}

func newMemoryStore() *memoryStore {
	return &memoryStore{
		objects: make(map[string]memoryObject),
	}
}

func (s *memoryStore) PutObject(_ context.Context, key string, body io.Reader, size int64, contentType string) error {
	data, err := io.ReadAll(body)
	if err != nil {
		return err
	}
	if size >= 0 && int64(len(data)) != size {
		return errors.New("put object size mismatch")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.objects[key] = memoryObject{
		data:         data,
		contentType:  contentType,
		lastModified: time.Now().UTC(),
	}
	return nil
}

func (s *memoryStore) GetObject(_ context.Context, key string) (io.ReadCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	obj, ok := s.objects[key]
	if !ok {
		return nil, os.ErrNotExist
	}
	cp := append([]byte(nil), obj.data...)
	return io.NopCloser(bytes.NewReader(cp)), nil
}

func (s *memoryStore) ListObjects(_ context.Context, prefix string) ([]ObjectInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []ObjectInfo
	for k, obj := range s.objects {
		if strings.HasPrefix(k, prefix) {
			out = append(out, ObjectInfo{
				Key:          k,
				Size:         int64(len(obj.data)),
				LastModified: obj.lastModified,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out, nil
}

func (s *memoryStore) DeleteObject(_ context.Context, key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.objects, key)
	return nil
}

type fakeDumper struct {
	payload []byte
	err     error
}

func (d *fakeDumper) Dump(_ context.Context, dstPath string) error {
	if d.err != nil {
		return d.err
	}
	return os.WriteFile(dstPath, d.payload, 0o600)
}

type fakeRestorer struct {
	verifyCalls  int
	restoreCalls int
	restoredData []byte
	verifyErr    error
	restoreErr   error
}

func (r *fakeRestorer) VerifyDump(_ context.Context, dumpPath string) (int, error) {
	r.verifyCalls++
	if r.verifyErr != nil {
		return 0, r.verifyErr
	}
	if _, err := os.ReadFile(dumpPath); err != nil {
		return 0, err
	}
	return 5, nil
}

func (r *fakeRestorer) Restore(_ context.Context, dumpPath string) error {
	r.restoreCalls++
	if r.restoreErr != nil {
		return r.restoreErr
	}
	data, err := os.ReadFile(dumpPath)
	if err != nil {
		return err
	}
	r.restoredData = data
	return nil
}

type fakeInspector struct {
	snapshot DatabaseSnapshot
	err      error
}

func (i *fakeInspector) Inspect(_ context.Context) (DatabaseSnapshot, error) {
	if i.err != nil {
		return DatabaseSnapshot{}, i.err
	}
	return i.snapshot, nil
}

type fakeRecorder struct {
	mu   sync.Mutex
	runs []RunRecord
}

func (r *fakeRecorder) RecordRun(_ context.Context, run RunRecord) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.runs = append(r.runs, run)
	return nil
}

func TestManager_FullBackupAndRestoreLatestAndByID(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	store := newMemoryStore()
	dumper := &fakeDumper{payload: []byte("PGDMP-v1-database-bytes")}
	restorer := &fakeRestorer{}
	inspector := &fakeInspector{
		snapshot: DatabaseSnapshot{
			TableCounts:         map[string]int64{"messages": 12, "attachments": 2},
			AttachmentCount:     2,
			AttachmentBytes:     26,
			AttachmentChecksums: map[string]string{"1": "abc", "2": "def"},
		},
	}
	recorder := &fakeRecorder{}

	srcAttachments := filepath.Join(t.TempDir(), "src-attachments")
	if err := os.MkdirAll(filepath.Join(srcAttachments, "nested"), 0o700); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(srcAttachments, "a.txt"), []byte("attachment-a"), 0o600); err != nil {
		t.Fatalf("write a.txt: %v", err)
	}
	if err := os.WriteFile(filepath.Join(srcAttachments, "nested", "b.bin"), []byte("attachment-b!!"), 0o600); err != nil {
		t.Fatalf("write b.bin: %v", err)
	}

	now := time.Date(2026, time.May, 10, 12, 0, 0, 0, time.UTC)
	mgr, err := NewManager(
		Config{
			Prefix:         "zmail-prod",
			EncryptionKey:  testEncryptionKey(0x70),
			Retention:      RetentionPolicy{Daily: 7, Weekly: 4},
			AttachmentsDir: srcAttachments,
			Now:            func() time.Time { return now },
		},
		store, dumper, restorer, inspector, recorder,
	)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	// Backup #1
	run1, err := mgr.Backup(ctx, BackupOptions{Trigger: TriggerScheduled})
	if err != nil {
		t.Fatalf("Backup 1: %v", err)
	}
	if run1.Status != RunStatusSucceeded {
		t.Fatalf("run1 status = %q, want succeeded", run1.Status)
	}
	if run1.AttachmentCount != 2 {
		t.Fatalf("run1 attachment count = %d, want 2", run1.AttachmentCount)
	}
	if !strings.HasPrefix(run1.StorageKey, "zmail-prod/backups/") {
		t.Fatalf("unexpected storage key: %s", run1.StorageKey)
	}

	// Backup #2 with updated dump payload one day later
	now = now.Add(24 * time.Hour)
	dumper.payload = []byte("PGDMP-v2-newer-database-bytes")
	run2, err := mgr.Backup(ctx, BackupOptions{Trigger: TriggerManual})
	if err != nil {
		t.Fatalf("Backup 2: %v", err)
	}

	if len(recorder.runs) != 2 {
		t.Fatalf("recorded runs = %d, want 2", len(recorder.runs))
	}

	backups, err := mgr.ListBackups(ctx)
	if err != nil {
		t.Fatalf("ListBackups: %v", err)
	}
	if len(backups) != 2 {
		t.Fatalf("listed backups = %d, want 2", len(backups))
	}
	if backups[0].BackupID != run2.BackupID || backups[1].BackupID != run1.BackupID {
		t.Fatalf("unexpected backup list order: %+v", backups)
	}
	if backups[0].Tier != TierDailyWeekly {
		t.Fatalf("backups[0].Tier = %q, want %q", backups[0].Tier, TierDailyWeekly)
	}

	// Restore "latest" (should restore backup #2)
	restoreDirLatest := filepath.Join(t.TempDir(), "restored-latest")
	resLatest, err := mgr.Restore(ctx, RestoreOptions{
		BackupID:       "latest",
		AttachmentsDir: restoreDirLatest,
	})
	if err != nil {
		t.Fatalf("Restore latest: %v", err)
	}
	if resLatest.BackupID != run2.BackupID {
		t.Fatalf("restored latest id = %q, want %q", resLatest.BackupID, run2.BackupID)
	}
	if resLatest.VerifiedOnly {
		t.Fatal("expected VerifiedOnly=false")
	}
	if resLatest.RestoredAttachments != 2 {
		t.Fatalf("restored attachments = %d, want 2", resLatest.RestoredAttachments)
	}
	if string(restorer.restoredData) != "PGDMP-v2-newer-database-bytes" {
		t.Fatalf("restored dump mismatch: %q", string(restorer.restoredData))
	}
	gotAtt, err := os.ReadFile(filepath.Join(restoreDirLatest, "nested", "b.bin"))
	if err != nil || string(gotAtt) != "attachment-b!!" {
		t.Fatalf("restored nested attachment mismatch: %q, err=%v", string(gotAtt), err)
	}

	// Restore explicit ID (backup #1)
	restoreDirID := filepath.Join(t.TempDir(), "restored-id")
	resByID, err := mgr.Restore(ctx, RestoreOptions{
		BackupID:       run1.BackupID,
		AttachmentsDir: restoreDirID,
	})
	if err != nil {
		t.Fatalf("Restore by ID: %v", err)
	}
	if resByID.BackupID != run1.BackupID {
		t.Fatalf("restored id = %q, want %q", resByID.BackupID, run1.BackupID)
	}
	if string(restorer.restoredData) != "PGDMP-v1-database-bytes" {
		t.Fatalf("restored dump mismatch for backup 1: %q", string(restorer.restoredData))
	}
}

func TestManager_RetentionPruning(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	store := newMemoryStore()
	dumper := &fakeDumper{payload: []byte("dump-data")}
	recorder := &fakeRecorder{}

	now := time.Date(2026, time.May, 1, 10, 0, 0, 0, time.UTC)
	mgr, err := NewManager(
		Config{
			Prefix:        "zmail",
			EncryptionKey: testEncryptionKey(0x71),
			Retention:     RetentionPolicy{Daily: 2, Weekly: 0},
			Now:           func() time.Time { return now },
		},
		store, dumper, nil, nil, recorder,
	)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	var ids []string
	for day := 0; day < 4; day++ {
		now = time.Date(2026, time.May, 1+day, 10, 0, 0, 0, time.UTC)
		run, runErr := mgr.Backup(ctx, BackupOptions{Trigger: TriggerScheduled})
		if runErr != nil {
			t.Fatalf("Backup day %d: %v", day, runErr)
		}
		ids = append(ids, run.BackupID)
		if day >= 2 && run.PrunedCount != 1 {
			t.Fatalf("day %d: pruned count = %d, want 1", day, run.PrunedCount)
		}
	}

	backups, err := mgr.ListBackups(ctx)
	if err != nil {
		t.Fatalf("ListBackups: %v", err)
	}
	if len(backups) != 2 {
		t.Fatalf("remaining backups = %d, want 2", len(backups))
	}
	if backups[0].BackupID != ids[3] || backups[1].BackupID != ids[2] {
		t.Fatalf("unexpected surviving backups: %+v", backups)
	}

	// Verify both bundle and metadata were deleted for pruned backups.
	objs, err := store.ListObjects(ctx, "zmail/backups/")
	if err != nil {
		t.Fatalf("ListObjects: %v", err)
	}
	if len(objs) != 4 {
		t.Fatalf("remaining s3 objects = %d, want 4 (2 bundles + 2 metadata)", len(objs))
	}
}

func TestManager_FailedBackupRecordingAndKeySanitization(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	store := newMemoryStore()
	key := []byte("0123456789abcdef0123456789abcdef")
	// Simulate a buggy external dependency accidentally echoing the key in its error string.
	dumper := &fakeDumper{err: errors.New("pg_dump failed with key=" + string(key))}
	recorder := &fakeRecorder{}

	mgr, err := NewManager(
		Config{
			Prefix:        "zmail",
			EncryptionKey: key,
			Retention:     RetentionPolicy{Daily: 7, Weekly: 4},
		},
		store, dumper, nil, nil, recorder,
	)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	run, err := mgr.Backup(ctx, BackupOptions{Trigger: TriggerScheduled})
	if err == nil {
		t.Fatal("expected backup failure, got nil")
	}
	if run.Status != RunStatusFailed {
		t.Fatalf("run status = %q, want failed", run.Status)
	}
	if len(recorder.runs) != 1 {
		t.Fatalf("recorded runs = %d, want 1", len(recorder.runs))
	}
	if recorder.runs[0].Status != RunStatusFailed {
		t.Fatalf("recorded status = %q, want failed", recorder.runs[0].Status)
	}
	if strings.Contains(recorder.runs[0].ErrorSummary, string(key)) {
		t.Fatalf("error summary leaked encryption key: %q", recorder.runs[0].ErrorSummary)
	}
	if !strings.Contains(recorder.runs[0].ErrorSummary, "[REDACTED]") {
		t.Fatalf("expected sanitized placeholder in error summary: %q", recorder.runs[0].ErrorSummary)
	}
}

func TestManager_RestoreVerifyOnlyDoesNotMutate(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	store := newMemoryStore()
	dumper := &fakeDumper{payload: []byte("dump-verify-only")}
	restorer := &fakeRestorer{}

	mgr, err := NewManager(
		Config{
			Prefix:        "zmail",
			EncryptionKey: testEncryptionKey(0x72),
			Retention:     RetentionPolicy{Daily: 7, Weekly: 4},
		},
		store, dumper, restorer, nil, nil,
	)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	run, err := mgr.Backup(ctx, BackupOptions{})
	if err != nil {
		t.Fatalf("Backup: %v", err)
	}

	res, err := mgr.Restore(ctx, RestoreOptions{
		BackupID:   run.BackupID,
		VerifyOnly: true,
	})
	if err != nil {
		t.Fatalf("Restore verify-only: %v", err)
	}
	if !res.VerifiedOnly {
		t.Fatal("expected VerifiedOnly=true")
	}
	if restorer.verifyCalls != 1 {
		t.Fatalf("verifyCalls = %d, want 1", restorer.verifyCalls)
	}
	if restorer.restoreCalls != 0 {
		t.Fatalf("restoreCalls = %d, want 0", restorer.restoreCalls)
	}
}

func TestManager_RestoreTamperedCiphertextRejected(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	store := newMemoryStore()
	dumper := &fakeDumper{payload: []byte("dump-tamper-test")}
	restorer := &fakeRestorer{}

	mgr, err := NewManager(
		Config{
			Prefix:        "zmail",
			EncryptionKey: testEncryptionKey(0x73),
			Retention:     RetentionPolicy{Daily: 7, Weekly: 4},
		},
		store, dumper, restorer, nil, nil,
	)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	run, err := mgr.Backup(ctx, BackupOptions{})
	if err != nil {
		t.Fatalf("Backup: %v", err)
	}

	// Flip a byte in the stored ciphertext object.
	store.mu.Lock()
	obj := store.objects[run.StorageKey]
	obj.data[len(obj.data)-1] ^= 0xFF
	store.objects[run.StorageKey] = obj
	store.mu.Unlock()

	_, err = mgr.Restore(ctx, RestoreOptions{BackupID: run.BackupID})
	if !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch for tampered ciphertext, got %v", err)
	}
	if restorer.restoreCalls != 0 {
		t.Fatalf("restore must not run on tampered ciphertext")
	}
}

func TestManager_RestoreWrongKeyRejected(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	store := newMemoryStore()
	dumper := &fakeDumper{payload: []byte("dump-wrong-key")}
	restorer := &fakeRestorer{}

	writerMgr, err := NewManager(
		Config{
			Prefix:        "zmail",
			EncryptionKey: testEncryptionKey(0x74),
			Retention:     RetentionPolicy{Daily: 7, Weekly: 4},
		},
		store, dumper, restorer, nil, nil,
	)
	if err != nil {
		t.Fatalf("NewManager writer: %v", err)
	}

	run, err := writerMgr.Backup(ctx, BackupOptions{})
	if err != nil {
		t.Fatalf("Backup: %v", err)
	}

	readerMgr, err := NewManager(
		Config{
			Prefix:        "zmail",
			EncryptionKey: testEncryptionKey(0x75),
			Retention:     RetentionPolicy{Daily: 7, Weekly: 4},
		},
		store, nil, restorer, nil, nil,
	)
	if err != nil {
		t.Fatalf("NewManager reader: %v", err)
	}

	_, err = readerMgr.Restore(ctx, RestoreOptions{BackupID: run.BackupID})
	if !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("expected ErrDecryptFailed for wrong key, got %v", err)
	}
	if restorer.restoreCalls != 0 {
		t.Fatalf("restore must not run on wrong key")
	}
}

func TestEvaluateHealth_AllStates(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, time.May, 20, 12, 0, 0, 0, time.UTC)
	interval := 24 * time.Hour

	recentSuccess := &RunRecord{
		Status:      RunStatusSucceeded,
		CompletedAt: now.Add(-2 * time.Hour),
	}
	staleSuccess := &RunRecord{
		Status:      RunStatusSucceeded,
		CompletedAt: now.Add(-60 * time.Hour),
	}
	recentFailure := &RunRecord{
		Status:      RunStatusFailed,
		CompletedAt: now.Add(-1 * time.Hour),
	}

	cases := []struct {
		name          string
		enabled       bool
		interval      time.Duration
		latestRun     *RunRecord
		latestSuccess *RunRecord
		want          string
	}{
		{
			name:          "disabled",
			enabled:       false,
			interval:      interval,
			latestRun:     recentSuccess,
			latestSuccess: recentSuccess,
			want:          StatusDisabled,
		},
		{
			name:          "never_run",
			enabled:       true,
			interval:      interval,
			latestRun:     nil,
			latestSuccess: nil,
			want:          StatusNeverRun,
		},
		{
			name:          "healthy",
			enabled:       true,
			interval:      interval,
			latestRun:     recentSuccess,
			latestSuccess: recentSuccess,
			want:          StatusHealthy,
		},
		{
			name:          "degraded_overdue_success",
			enabled:       true,
			interval:      interval,
			latestRun:     staleSuccess,
			latestSuccess: staleSuccess,
			want:          StatusDegraded,
		},
		{
			name:          "degraded_failed_but_recent_success",
			enabled:       true,
			interval:      interval,
			latestRun:     recentFailure,
			latestSuccess: recentSuccess,
			want:          StatusDegraded,
		},
		{
			name:          "failing_no_prior_success",
			enabled:       true,
			interval:      interval,
			latestRun:     recentFailure,
			latestSuccess: nil,
			want:          StatusFailing,
		},
		{
			name:          "failing_stale_prior_success",
			enabled:       true,
			interval:      interval,
			latestRun:     recentFailure,
			latestSuccess: staleSuccess,
			want:          StatusFailing,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := EvaluateHealth(tc.enabled, tc.interval, tc.latestRun, tc.latestSuccess, now)
			if got != tc.want {
				t.Fatalf("EvaluateHealth = %q, want %q", got, tc.want)
			}
		})
	}
}

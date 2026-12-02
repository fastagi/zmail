package backup

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	// StatusDisabled indicates offsite backups are disabled in configuration.
	StatusDisabled = "disabled"
	// StatusNeverRun indicates offsite backups are enabled but no run has been recorded.
	StatusNeverRun = "never_run"
	// StatusHealthy indicates the latest backup succeeded within the expected schedule window.
	StatusHealthy = "healthy"
	// StatusDegraded indicates the latest successful backup is overdue beyond 1.5x the schedule interval.
	StatusDegraded = "degraded"
	// StatusFailing indicates the most recent backup run failed or no successful backup has completed.
	StatusFailing = "failing"

	// RunStatusSucceeded marks a completed backup run.
	RunStatusSucceeded = "succeeded"
	// RunStatusFailed marks a failed backup run.
	RunStatusFailed = "failed"

	// TriggerScheduled identifies a scheduler-initiated backup run.
	TriggerScheduled = "scheduled"
	// TriggerManual identifies an operator-initiated backup run.
	TriggerManual = "manual"

	maxMetadataBytes     = 1024 * 1024
	maxErrorSummaryBytes = 512
)

var (
	// ErrBackupNotFound indicates the requested backup ID does not exist in remote storage.
	ErrBackupNotFound = errors.New("backup: backup not found")
	// ErrInvalidBackupID indicates a malformed or unsafe backup identifier.
	ErrInvalidBackupID = errors.New("backup: invalid backup id")
	// ErrTargetDatabaseNotEmpty indicates the target database already has tables and requires Force=true.
	ErrTargetDatabaseNotEmpty = errors.New("backup: target database is not empty; pass --force to overwrite")
	// ErrBackupInProgress indicates another backup operation already holds the exclusive backup lock.
	ErrBackupInProgress = errors.New("backup: another backup is already in progress")
)

// Store abstracts object storage operations for offsite encrypted backup artifacts.
type Store interface {
	PutObject(ctx context.Context, key string, body io.Reader, size int64, contentType string) error
	GetObject(ctx context.Context, key string) (io.ReadCloser, error)
	ListObjects(ctx context.Context, prefix string) ([]ObjectInfo, error)
	DeleteObject(ctx context.Context, key string) error
}

// DatabaseDumper dumps the live database to a local file path.
type DatabaseDumper interface {
	Dump(ctx context.Context, dstPath string) error
}

// DatabaseRestorer verifies and restores a local database dump file.
type DatabaseRestorer interface {
	Restore(ctx context.Context, dumpPath string, force bool) error
	VerifyDump(ctx context.Context, dumpPath string) (tableCount int, err error)
}

// DatabaseInspector collects table row counts and attachment metadata prior to packaging.
type DatabaseInspector interface {
	Inspect(ctx context.Context) (DatabaseSnapshot, error)
}

// RunRecorder persists backup execution history for audit and health reporting.
type RunRecorder interface {
	RecordRun(ctx context.Context, run RunRecord) error
}

// Locker serializes backup runs across concurrent workers or manual CLI invocations.
type Locker interface {
	Acquire(ctx context.Context) (release func() error, err error)
}

// ObjectInfo describes an object returned by Store.ListObjects.
type ObjectInfo struct {
	Key          string    `json:"key"`
	Size         int64     `json:"size"`
	LastModified time.Time `json:"last_modified"`
}

// DatabaseSnapshot captures row counts and attachment metadata from the source database.
type DatabaseSnapshot struct {
	TableCounts         map[string]int64  `json:"table_counts"`
	AttachmentCount     int               `json:"attachment_count"`
	AttachmentBytes     int64             `json:"attachment_bytes"`
	AttachmentChecksums map[string]string `json:"attachment_checksums"`
}

// Metadata is the non-sensitive JSON document stored alongside each encrypted backup bundle.
type Metadata struct {
	FormatVersion    int       `json:"format_version"`
	BackupID         string    `json:"backup_id"`
	CreatedAt        time.Time `json:"created_at"`
	Encryption       string    `json:"encryption"`
	StorageKey       string    `json:"storage_key"`
	SizeBytes        int64     `json:"size_bytes"`
	DatabaseBytes    int64     `json:"database_bytes"`
	AttachmentsBytes int64     `json:"attachments_bytes"`
	AttachmentCount  int       `json:"attachment_count"`
	CiphertextSHA256 string    `json:"ciphertext_sha256"`
	Tier             string    `json:"tier,omitempty"`
}

// RunRecord captures the outcome and metrics of a single backup execution.
type RunRecord struct {
	ID               int64     `json:"id"`
	BackupID         string    `json:"backup_id"`
	Status           string    `json:"status"`
	Trigger          string    `json:"trigger"`
	StorageKey       string    `json:"storage_key"`
	Encryption       string    `json:"encryption"`
	SizeBytes        int64     `json:"size_bytes"`
	DatabaseBytes    int64     `json:"database_bytes"`
	AttachmentsBytes int64     `json:"attachments_bytes"`
	AttachmentCount  int       `json:"attachment_count"`
	CiphertextSHA256 string    `json:"ciphertext_sha256"`
	PrunedCount      int       `json:"pruned_count"`
	ErrorSummary     string    `json:"error_summary"`
	StartedAt        time.Time `json:"started_at"`
	CompletedAt      time.Time `json:"completed_at"`
	DurationMS       int64     `json:"duration_ms"`
}

// Config configures a Manager instance.
type Config struct {
	Prefix                string           `json:"prefix"`
	EncryptionKey         []byte           `json:"-"`
	Retention             RetentionPolicy  `json:"retention"`
	AttachmentsDir        string           `json:"attachments_dir"`
	RequireAttachmentsDir bool             `json:"require_attachments_dir"`
	Locker                Locker           `json:"-"`
	Now                   func() time.Time `json:"-"`
}

// BackupOptions configures an individual Backup invocation.
type BackupOptions struct {
	Trigger               string
	AttachmentsDir        string
	RequireAttachmentsDir bool
}

// RestoreOptions configures an individual Restore invocation.
type RestoreOptions struct {
	BackupID       string
	VerifyOnly     bool
	Force          bool
	AttachmentsDir string
}

// RestoreResult reports the outcome of a restore or verify-only operation.
type RestoreResult struct {
	BackupID            string   `json:"backup_id"`
	VerifiedOnly        bool     `json:"verified_only"`
	Manifest            Manifest `json:"manifest"`
	RestoredAttachments int      `json:"restored_attachments"`
}

// EvaluateHealth derives the operational health status of the offsite backup subsystem.
func EvaluateHealth(
	enabled bool,
	scheduleInterval time.Duration,
	latestRun *RunRecord,
	latestSuccess *RunRecord,
	now time.Time,
) string {
	if !enabled {
		return StatusDisabled
	}
	if latestRun == nil && latestSuccess == nil {
		return StatusNeverRun
	}
	if latestRun != nil && latestRun.Status == RunStatusFailed {
		return StatusFailing
	}
	if latestSuccess == nil {
		return StatusFailing
	}
	overdueLimit := scheduleInterval + scheduleInterval/2
	if scheduleInterval > 0 && now.Sub(runTimestamp(latestSuccess)) > overdueLimit {
		return StatusDegraded
	}
	return StatusHealthy
}

func runTimestamp(run *RunRecord) time.Time {
	if !run.CompletedAt.IsZero() {
		return run.CompletedAt
	}
	return run.StartedAt
}

// Manager coordinates offsite encrypted backup creation, retention pruning, listing, and restore.
type Manager struct {
	prefix                string
	encryptionKey         []byte
	retention             RetentionPolicy
	attachmentsDir        string
	requireAttachmentsDir bool
	locker                Locker
	now                   func() time.Time
	store                 Store
	dumper                DatabaseDumper
	restorer              DatabaseRestorer
	inspector             DatabaseInspector
	recorder              RunRecorder
}

// NewManager validates configuration and constructs a Manager.
func NewManager(
	cfg Config,
	store Store,
	dumper DatabaseDumper,
	restorer DatabaseRestorer,
	inspector DatabaseInspector,
	recorder RunRecorder,
) (*Manager, error) {
	if store == nil {
		return nil, errors.New("backup: object store is required")
	}
	if len(cfg.EncryptionKey) < MinEncryptionKeyBytes {
		return nil, ErrInvalidEncryptionKey
	}
	if err := cfg.Retention.Validate(); err != nil {
		return nil, err
	}

	keyCopy := make([]byte, len(cfg.EncryptionKey))
	copy(keyCopy, cfg.EncryptionKey)

	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = func() time.Time { return time.Now().UTC() }
	}

	return &Manager{
		prefix:                strings.Trim(strings.TrimSpace(cfg.Prefix), "/"),
		encryptionKey:         keyCopy,
		retention:             cfg.Retention,
		attachmentsDir:        cfg.AttachmentsDir,
		requireAttachmentsDir: cfg.RequireAttachmentsDir,
		locker:                cfg.Locker,
		now:                   nowFn,
		store:                 store,
		dumper:                dumper,
		restorer:              restorer,
		inspector:             inspector,
		recorder:              recorder,
	}, nil
}

// Backup dumps the database, packages attachments, encrypts the bundle, uploads artifacts,
// enforces retention, and records the run outcome.
func (m *Manager) Backup(ctx context.Context, opts BackupOptions) (retRun RunRecord, retErr error) {
	if m.locker != nil {
		release, err := m.locker.Acquire(ctx)
		if err != nil {
			return RunRecord{}, m.wrapSanitizedError(err)
		}
		if release != nil {
			defer func() {
				if relErr := release(); relErr != nil && retErr == nil {
					retErr = m.wrapSanitizedError(fmt.Errorf("backup: release lock: %w", relErr))
				}
			}()
		}
	}

	startedAt := m.now().UTC()
	trigger := strings.TrimSpace(opts.Trigger)
	if trigger == "" {
		trigger = TriggerManual
	}

	backupID, err := generateBackupID(startedAt)
	if err != nil {
		return RunRecord{}, err
	}

	run := RunRecord{
		BackupID:   backupID,
		Status:     RunStatusFailed,
		Trigger:    trigger,
		Encryption: EncryptionAlgorithm,
		StartedAt:  startedAt,
	}

	finalize := func(opErr error) (RunRecord, error) {
		completedAt := m.now().UTC()
		run.CompletedAt = completedAt
		durMS := completedAt.Sub(startedAt).Milliseconds()
		if durMS < 0 {
			durMS = 0
		}
		run.DurationMS = durMS

		if opErr != nil {
			run.Status = RunStatusFailed
			run.ErrorSummary = m.sanitizeError(opErr)
		} else {
			run.Status = RunStatusSucceeded
			run.ErrorSummary = ""
		}

		if m.recorder != nil {
			if recErr := m.recorder.RecordRun(ctx, run); recErr != nil && opErr == nil {
				return run, m.wrapSanitizedError(fmt.Errorf("backup: record backup run: %w", recErr))
			}
		}
		return run, m.wrapSanitizedError(opErr)
	}

	if m.dumper == nil {
		return finalize(errors.New("backup: database dumper is not configured"))
	}

	tmpDir, err := os.MkdirTemp("", "zmail-backup-*")
	if err != nil {
		return finalize(fmt.Errorf("backup: create temp dir: %w", err))
	}
	if err = os.Chmod(tmpDir, 0o700); err != nil {
		_ = os.RemoveAll(tmpDir)
		return finalize(fmt.Errorf("backup: secure temp dir: %w", err))
	}
	defer func() {
		_ = os.RemoveAll(tmpDir)
	}()

	dumpPath := filepath.Join(tmpDir, databaseDumpEntryName)
	if err = m.dumper.Dump(ctx, dumpPath); err != nil {
		return finalize(fmt.Errorf("backup: dump database: %w", err))
	}

	var snapshot DatabaseSnapshot
	if m.inspector != nil {
		snapshot, err = m.inspector.Inspect(ctx)
		if err != nil {
			return finalize(fmt.Errorf("backup: inspect database: %w", err))
		}
	}

	attachmentsDir := opts.AttachmentsDir
	if attachmentsDir == "" {
		attachmentsDir = m.attachmentsDir
	}

	manifest := Manifest{
		FormatVersion: FormatVersion,
		BackupID:      backupID,
		CreatedAt:     startedAt,
		Encryption:    EncryptionAlgorithm,
		Database: DatabaseManifest{
			Format:      "pg_custom",
			Filename:    databaseDumpEntryName,
			TableCounts: snapshot.TableCounts,
		},
		Attachments: AttachmentsManifest{
			DBAttachmentCount:     snapshot.AttachmentCount,
			DBAttachmentBytes:     snapshot.AttachmentBytes,
			DBAttachmentChecksums: snapshot.AttachmentChecksums,
		},
	}

	requireDir := m.requireAttachmentsDir || opts.RequireAttachmentsDir || strings.TrimSpace(opts.AttachmentsDir) != ""
	bundlePath := filepath.Join(tmpDir, "bundle.tar.gz")
	manifest, err = CreateBundle(bundlePath, dumpPath, attachmentsDir, requireDir, manifest)
	if err != nil {
		return finalize(err)
	}

	encPath := filepath.Join(tmpDir, "bundle.tar.gz.enc")
	encSize, ciphertextSHA256, err := encryptFile(bundlePath, encPath, m.encryptionKey)
	if err != nil {
		return finalize(err)
	}

	storageKey := m.bundleKey(backupID)
	if err = m.uploadFile(ctx, storageKey, encPath, encSize, "application/octet-stream"); err != nil {
		return finalize(fmt.Errorf("backup: upload encrypted bundle: %w", err))
	}

	meta := Metadata{
		FormatVersion:    FormatVersion,
		BackupID:         backupID,
		CreatedAt:        startedAt,
		Encryption:       EncryptionAlgorithm,
		StorageKey:       storageKey,
		SizeBytes:        encSize,
		DatabaseBytes:    manifest.Database.SizeBytes,
		AttachmentsBytes: manifest.Attachments.FileBytes,
		AttachmentCount:  manifest.Attachments.FileCount,
		CiphertextSHA256: ciphertextSHA256,
	}
	metaBytes, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return finalize(fmt.Errorf("backup: marshal metadata: %w", err))
	}

	if err = m.store.PutObject(
		ctx,
		m.metadataKey(backupID),
		bytes.NewReader(metaBytes),
		int64(len(metaBytes)),
		"application/json",
	); err != nil {
		return finalize(fmt.Errorf("backup: upload metadata: %w", err))
	}

	prunedCount, err := m.enforceRetention(ctx, backupID)
	if err != nil {
		return finalize(fmt.Errorf("backup: enforce retention: %w", err))
	}

	run.StorageKey = storageKey
	run.SizeBytes = encSize
	run.DatabaseBytes = manifest.Database.SizeBytes
	run.AttachmentsBytes = manifest.Attachments.FileBytes
	run.AttachmentCount = manifest.Attachments.FileCount
	run.CiphertextSHA256 = ciphertextSHA256
	run.PrunedCount = prunedCount

	return finalize(nil)
}

// ListBackups enumerates backup metadata objects under <prefix>/backups/,
// computes retention tiers via PlanRetention, and returns metadata newest-first.
func (m *Manager) ListBackups(ctx context.Context) ([]Metadata, error) {
	items, _, err := m.loadAllMetadata(ctx)
	if err != nil {
		return nil, err
	}

	entries := make([]BackupEntry, 0, len(items))
	for _, meta := range items {
		entries = append(entries, BackupEntry{
			ID:        meta.BackupID,
			CreatedAt: meta.CreatedAt,
		})
	}

	plan, err := PlanRetention(entries, m.retention)
	if err != nil {
		return nil, err
	}

	for i := range items {
		items[i].Tier = plan.Tiers[items[i].BackupID]
	}
	return items, nil
}

// Restore downloads, verifies, decrypts, and unpacks a backup bundle.
// When opts.VerifyOnly is true, the database dump is verified without mutating the live database or attachments.
func (m *Manager) Restore(ctx context.Context, opts RestoreOptions) (RestoreResult, error) {
	if m.restorer == nil {
		return RestoreResult{}, errors.New("backup: database restorer is not configured")
	}

	meta, err := m.resolveBackupMetadata(ctx, opts.BackupID)
	if err != nil {
		return RestoreResult{}, err
	}

	tmpDir, err := os.MkdirTemp("", "zmail-restore-*")
	if err != nil {
		return RestoreResult{}, fmt.Errorf("backup: create restore temp dir: %w", err)
	}
	if err = os.Chmod(tmpDir, 0o700); err != nil {
		_ = os.RemoveAll(tmpDir)
		return RestoreResult{}, fmt.Errorf("backup: secure restore temp dir: %w", err)
	}
	defer func() {
		_ = os.RemoveAll(tmpDir)
	}()

	storageKey := meta.StorageKey
	if storageKey == "" {
		storageKey = m.bundleKey(meta.BackupID)
	}

	encPath := filepath.Join(tmpDir, "bundle.tar.gz.enc")
	downloadedSize, actualSHA, err := m.downloadWithSHA256(ctx, storageKey, encPath)
	if err != nil {
		return RestoreResult{}, fmt.Errorf("backup: download encrypted bundle: %w", err)
	}

	if meta.CiphertextSHA256 == "" || !strings.EqualFold(meta.CiphertextSHA256, actualSHA) {
		return RestoreResult{}, fmt.Errorf("%w: ciphertext sha256 verification failed", ErrChecksumMismatch)
	}
	if meta.SizeBytes > 0 && downloadedSize != meta.SizeBytes {
		return RestoreResult{}, fmt.Errorf("%w: ciphertext size verification failed", ErrChecksumMismatch)
	}

	bundlePath := filepath.Join(tmpDir, "bundle.tar.gz")
	if err = decryptFile(encPath, bundlePath, m.encryptionKey); err != nil {
		return RestoreResult{}, err
	}

	extractDir := filepath.Join(tmpDir, "extracted")
	manifest, dumpPath, extractedAttachmentsDir, err := ExtractBundle(bundlePath, extractDir)
	if err != nil {
		return RestoreResult{}, err
	}
	if manifest.BackupID != "" && manifest.BackupID != meta.BackupID {
		return RestoreResult{}, fmt.Errorf("%w: manifest backup id mismatch", ErrInvalidManifest)
	}

	if _, err = m.restorer.VerifyDump(ctx, dumpPath); err != nil {
		return RestoreResult{}, fmt.Errorf("backup: verify database dump: %w", err)
	}

	if opts.VerifyOnly {
		return RestoreResult{
			BackupID:            meta.BackupID,
			VerifiedOnly:        true,
			Manifest:            manifest,
			RestoredAttachments: 0,
		}, nil
	}

	if err = m.restorer.Restore(ctx, dumpPath, opts.Force); err != nil {
		return RestoreResult{}, fmt.Errorf("backup: restore database: %w", err)
	}

	targetAttachmentsDir := opts.AttachmentsDir
	if targetAttachmentsDir == "" {
		targetAttachmentsDir = m.attachmentsDir
	}

	restoredCount, err := restoreAttachments(extractedAttachmentsDir, targetAttachmentsDir, manifest.Attachments.Files)
	if err != nil {
		return RestoreResult{}, err
	}

	return RestoreResult{
		BackupID:            meta.BackupID,
		VerifiedOnly:        false,
		Manifest:            manifest,
		RestoredAttachments: restoredCount,
	}, nil
}

func (m *Manager) enforceRetention(ctx context.Context, currentBackupID string) (int, error) {
	items, metaByID, err := m.loadAllMetadata(ctx)
	if err != nil {
		return 0, err
	}

	entries := make([]BackupEntry, 0, len(items))
	for _, meta := range items {
		entries = append(entries, BackupEntry{
			ID:        meta.BackupID,
			CreatedAt: meta.CreatedAt,
		})
	}

	plan, err := PlanRetention(entries, m.retention)
	if err != nil {
		return 0, err
	}

	pruned := 0
	for _, entry := range plan.Prune {
		if currentBackupID != "" && entry.ID == currentBackupID {
			continue
		}
		meta := metaByID[entry.ID]
		bundleKey := meta.StorageKey
		if bundleKey == "" {
			bundleKey = m.bundleKey(entry.ID)
		}
		if err := m.store.DeleteObject(ctx, m.metadataKey(entry.ID)); err != nil {
			return pruned, fmt.Errorf("delete pruned metadata %q: %w", entry.ID, err)
		}
		if err := m.store.DeleteObject(ctx, bundleKey); err != nil {
			return pruned, fmt.Errorf("delete pruned bundle %q: %w", entry.ID, err)
		}
		pruned++
	}
	return pruned, nil
}

func (m *Manager) loadAllMetadata(ctx context.Context) ([]Metadata, map[string]Metadata, error) {
	objects, err := m.store.ListObjects(ctx, m.backupsPrefix())
	if err != nil {
		return nil, nil, fmt.Errorf("backup: list backup objects: %w", err)
	}

	items := make([]Metadata, 0)
	byID := make(map[string]Metadata)
	for _, obj := range objects {
		if !strings.HasSuffix(obj.Key, "/metadata.json") {
			continue
		}
		meta, err := m.readMetadataObject(ctx, obj.Key)
		if err != nil {
			if errors.Is(err, ErrBackupNotFound) {
				continue
			}
			return nil, nil, err
		}
		items = append(items, meta)
		byID[meta.BackupID] = meta
	}

	sort.Slice(items, func(i, j int) bool {
		if !items[i].CreatedAt.Equal(items[j].CreatedAt) {
			return items[i].CreatedAt.After(items[j].CreatedAt)
		}
		return items[i].BackupID > items[j].BackupID
	})

	return items, byID, nil
}

func (m *Manager) resolveBackupMetadata(ctx context.Context, backupID string) (Metadata, error) {
	trimmed := strings.TrimSpace(backupID)
	if trimmed == "" || trimmed == "latest" {
		backups, err := m.ListBackups(ctx)
		if err != nil {
			return Metadata{}, err
		}
		if len(backups) == 0 {
			return Metadata{}, ErrBackupNotFound
		}
		return backups[0], nil
	}

	if err := validateBackupID(trimmed); err != nil {
		return Metadata{}, err
	}

	meta, err := m.readMetadataObject(ctx, m.metadataKey(trimmed))
	if err != nil {
		return Metadata{}, err
	}
	return meta, nil
}

func (m *Manager) readMetadataObject(ctx context.Context, key string) (Metadata, error) {
	rc, err := m.store.GetObject(ctx, key)
	if err != nil {
		return Metadata{}, fmt.Errorf("backup: fetch metadata %q: %w", key, err)
	}
	defer func() {
		_ = rc.Close()
	}()

	raw, err := io.ReadAll(io.LimitReader(rc, maxMetadataBytes+1))
	if err != nil {
		return Metadata{}, fmt.Errorf("backup: read metadata %q: %w", key, err)
	}
	if len(raw) > maxMetadataBytes {
		return Metadata{}, fmt.Errorf("backup: metadata object %q exceeds size limit", key)
	}

	var meta Metadata
	if err := json.Unmarshal(raw, &meta); err != nil {
		return Metadata{}, fmt.Errorf("backup: parse metadata %q: %w", key, err)
	}
	if err := validateBackupID(meta.BackupID); err != nil {
		return Metadata{}, err
	}
	return meta, nil
}

func (m *Manager) uploadFile(ctx context.Context, key string, filePath string, size int64, contentType string) error {
	f, err := os.Open(filePath)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	return m.store.PutObject(ctx, key, f, size, contentType)
}

func (m *Manager) downloadWithSHA256(ctx context.Context, key string, dstPath string) (int64, string, error) {
	rc, err := m.store.GetObject(ctx, key)
	if err != nil {
		return 0, "", err
	}
	defer func() { _ = rc.Close() }()

	out, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, "", err
	}

	h := sha256.New()
	n, copyErr := io.Copy(io.MultiWriter(out, h), rc)
	closeErr := out.Close()
	if copyErr != nil {
		return 0, "", copyErr
	}
	if closeErr != nil {
		return 0, "", closeErr
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

func (m *Manager) backupsPrefix() string {
	if m.prefix == "" {
		return "backups/"
	}
	return m.prefix + "/backups/"
}

func (m *Manager) bundleKey(backupID string) string {
	return m.backupsPrefix() + backupID + "/bundle.tar.gz.enc"
}

func (m *Manager) metadataKey(backupID string) string {
	return m.backupsPrefix() + backupID + "/metadata.json"
}

func generateBackupID(ts time.Time) (string, error) {
	var suffix [4]byte
	if _, err := io.ReadFull(rand.Reader, suffix[:]); err != nil {
		return "", fmt.Errorf("backup: generate backup id: %w", err)
	}
	return fmt.Sprintf("%s-%s", ts.UTC().Format("20060102T150405Z"), hex.EncodeToString(suffix[:])), nil
}

func validateBackupID(id string) error {
	if id == "" || id == "." || id == ".." ||
		strings.ContainsAny(id, "/\\\x00") ||
		strings.Contains(id, "..") {
		return fmt.Errorf("%w: %q", ErrInvalidBackupID, id)
	}
	return nil
}

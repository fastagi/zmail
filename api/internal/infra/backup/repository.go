package backup

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/wire"
	"gorm.io/gorm"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
)

const (
	defaultRecentRunsLimit = 20
	maxRecentRunsLimit     = 100
)

// ErrDatabaseUnavailable indicates the backup run repository has no database connection.
var ErrDatabaseUnavailable = errors.New("backup: database is unavailable")

// ProviderSet wires the backup run persistence repository into the infrastructure graph.
var ProviderSet = wire.NewSet(NewRepository)

// BackupRunPO maps backup execution history to the backup_runs table.
type BackupRunPO struct {
	ID               int64     `gorm:"column:id;primaryKey;autoIncrement"`
	BackupID         string    `gorm:"column:backup_id;type:varchar(64);not null"`
	Status           string    `gorm:"column:status;type:varchar(16);not null"`
	Trigger          string    `gorm:"column:trigger;type:varchar(16);not null"`
	StorageKey       string    `gorm:"column:storage_key;type:varchar(512);not null"`
	Encryption       string    `gorm:"column:encryption;type:varchar(32);not null"`
	SizeBytes        int64     `gorm:"column:size_bytes;not null"`
	DatabaseBytes    int64     `gorm:"column:database_bytes;not null"`
	AttachmentsBytes int64     `gorm:"column:attachments_bytes;not null"`
	AttachmentCount  int       `gorm:"column:attachment_count;not null"`
	CiphertextSHA256 string    `gorm:"column:ciphertext_sha256;type:varchar(64);not null"`
	PrunedCount      int       `gorm:"column:pruned_count;not null"`
	ErrorSummary     string    `gorm:"column:error_summary;type:text;not null"`
	StartedAt        time.Time `gorm:"column:started_at;not null"`
	CompletedAt      time.Time `gorm:"column:completed_at;not null"`
	DurationMS       int64     `gorm:"column:duration_ms;not null"`
}

// TableName returns the PostgreSQL table name for backup runs.
func (BackupRunPO) TableName() string {
	return "backup_runs"
}

// Repository persists and queries backup execution history in PostgreSQL.
type Repository struct {
	db *gorm.DB
}

var _ backupcap.RunRecorder = (*Repository)(nil)

// NewRepository constructs a backup_runs repository backed by db.
func NewRepository(db *gorm.DB) *Repository {
	return &Repository{db: db}
}

// RecordRun inserts a completed or failed backup run record.
func (r *Repository) RecordRun(ctx context.Context, run backupcap.RunRecord) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if r == nil || r.db == nil {
		return ErrDatabaseUnavailable
	}

	po := backupRunToPO(run)
	if err := r.db.WithContext(ctx).Create(&po).Error; err != nil {
		return fmt.Errorf("backup: insert backup_runs row: %w", err)
	}
	return nil
}

// LatestRun returns the most recently completed backup run, or (nil, nil) if none exist.
func (r *Repository) LatestRun(ctx context.Context) (*backupcap.RunRecord, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if r == nil || r.db == nil {
		return nil, ErrDatabaseUnavailable
	}

	var po BackupRunPO
	err := r.db.WithContext(ctx).
		Order("completed_at DESC, id DESC").
		Limit(1).
		Take(&po).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("backup: query latest run: %w", err)
	}
	rec := backupRunFromPO(po)
	return &rec, nil
}

// LatestSuccessfulRun returns the most recent succeeded backup run, or (nil, nil) if none exist.
func (r *Repository) LatestSuccessfulRun(ctx context.Context) (*backupcap.RunRecord, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if r == nil || r.db == nil {
		return nil, ErrDatabaseUnavailable
	}

	var po BackupRunPO
	err := r.db.WithContext(ctx).
		Where("status = ?", backupcap.RunStatusSucceeded).
		Order("completed_at DESC, id DESC").
		Limit(1).
		Take(&po).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("backup: query latest successful run: %w", err)
	}
	rec := backupRunFromPO(po)
	return &rec, nil
}

// ListRecentRuns returns recent backup runs ordered newest-first, bounding limit to 1..100 (default 20).
func (r *Repository) ListRecentRuns(ctx context.Context, limit int) ([]backupcap.RunRecord, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if r == nil || r.db == nil {
		return nil, ErrDatabaseUnavailable
	}

	if limit <= 0 {
		limit = defaultRecentRunsLimit
	}
	if limit > maxRecentRunsLimit {
		limit = maxRecentRunsLimit
	}

	var rows []BackupRunPO
	if err := r.db.WithContext(ctx).
		Order("completed_at DESC, id DESC").
		Limit(limit).
		Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("backup: list recent runs: %w", err)
	}

	records := make([]backupcap.RunRecord, 0, len(rows))
	for _, row := range rows {
		records = append(records, backupRunFromPO(row))
	}
	return records, nil
}

func backupRunToPO(run backupcap.RunRecord) BackupRunPO {
	startedAt := run.StartedAt.UTC()
	if startedAt.IsZero() {
		startedAt = time.Now().UTC()
	}
	completedAt := run.CompletedAt.UTC()
	if completedAt.IsZero() {
		completedAt = startedAt
	}
	trigger := run.Trigger
	if trigger != backupcap.TriggerManual && trigger != backupcap.TriggerScheduled {
		trigger = backupcap.TriggerManual
	}
	status := run.Status
	if status != backupcap.RunStatusSucceeded && status != backupcap.RunStatusFailed {
		status = backupcap.RunStatusFailed
	}
	encryption := run.Encryption
	if encryption == "" {
		encryption = backupcap.EncryptionAlgorithm
	}

	return BackupRunPO{
		ID:               run.ID,
		BackupID:         run.BackupID,
		Status:           status,
		Trigger:          trigger,
		StorageKey:       run.StorageKey,
		Encryption:       encryption,
		SizeBytes:        max(run.SizeBytes, 0),
		DatabaseBytes:    max(run.DatabaseBytes, 0),
		AttachmentsBytes: max(run.AttachmentsBytes, 0),
		AttachmentCount:  max(run.AttachmentCount, 0),
		CiphertextSHA256: run.CiphertextSHA256,
		PrunedCount:      max(run.PrunedCount, 0),
		ErrorSummary:     run.ErrorSummary,
		StartedAt:        startedAt,
		CompletedAt:      completedAt,
		DurationMS:       max(run.DurationMS, 0),
	}
}

func backupRunFromPO(po BackupRunPO) backupcap.RunRecord {
	return backupcap.RunRecord{
		ID:               po.ID,
		BackupID:         po.BackupID,
		Status:           po.Status,
		Trigger:          po.Trigger,
		StorageKey:       po.StorageKey,
		Encryption:       po.Encryption,
		SizeBytes:        po.SizeBytes,
		DatabaseBytes:    po.DatabaseBytes,
		AttachmentsBytes: po.AttachmentsBytes,
		AttachmentCount:  po.AttachmentCount,
		CiphertextSHA256: po.CiphertextSHA256,
		PrunedCount:      po.PrunedCount,
		ErrorSummary:     po.ErrorSummary,
		StartedAt:        po.StartedAt.UTC(),
		CompletedAt:      po.CompletedAt.UTC(),
		DurationMS:       po.DurationMS,
	}
}

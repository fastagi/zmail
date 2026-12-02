package operator

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/pkg/response"
)

const maxOperatorBackupRuns = 20

// BackupRunReader loads recent offsite backup runs for operator status reporting.
type BackupRunReader interface {
	LatestRun(ctx context.Context) (*backupcap.RunRecord, error)
	LatestSuccessfulRun(ctx context.Context) (*backupcap.RunRecord, error)
	ListRecentRuns(ctx context.Context, limit int) ([]backupcap.RunRecord, error)
}

type backupStorageResponse struct {
	EndpointHost string `json:"endpoint_host"`
	Region       string `json:"region"`
	Bucket       string `json:"bucket"`
	Prefix       string `json:"prefix"`
}

type backupRetentionResponse struct {
	Daily  int `json:"daily"`
	Weekly int `json:"weekly"`
}

type backupRunResponse struct {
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

type backupsStatusResponse struct {
	Enabled            bool                    `json:"enabled"`
	Status             string                  `json:"status"`
	Storage            backupStorageResponse   `json:"storage"`
	Encryption         string                  `json:"encryption"`
	ScheduleInterval   string                  `json:"schedule_interval"`
	Retention          backupRetentionResponse `json:"retention"`
	LatestRun          *backupRunResponse      `json:"latest_run"`
	LatestSuccessfulAt *time.Time              `json:"latest_successful_at"`
	// fastbuild:bounded-list max=20 reason=recent_backup_run_history
	RecentRuns []backupRunResponse `json:"recent_runs"`
}

func newBackupRunResponse(record backupcap.RunRecord) backupRunResponse {
	return backupRunResponse{
		ID:               record.ID,
		BackupID:         record.BackupID,
		Status:           record.Status,
		Trigger:          record.Trigger,
		StorageKey:       record.StorageKey,
		Encryption:       record.Encryption,
		SizeBytes:        record.SizeBytes,
		DatabaseBytes:    record.DatabaseBytes,
		AttachmentsBytes: record.AttachmentsBytes,
		AttachmentCount:  record.AttachmentCount,
		CiphertextSHA256: record.CiphertextSHA256,
		PrunedCount:      record.PrunedCount,
		ErrorSummary:     record.ErrorSummary,
		StartedAt:        record.StartedAt.UTC(),
		CompletedAt:      record.CompletedAt.UTC(),
		DurationMS:       record.DurationMS,
	}
}

// Backups serves GET /v1/operator/backups. It exposes non-secret backup configuration, computed
// health status, and the bounded recent backup run history to operators with operator:manage.
func (h *Handler) Backups(c *gin.Context) {
	var backupCfg config.BackupConfig
	if h.cfg != nil {
		backupCfg = h.cfg.Backup
	}

	var (
		latestRun     *backupcap.RunRecord
		latestSuccess *backupcap.RunRecord
		recent        []backupcap.RunRecord
		err           error
	)

	if h.backups != nil {
		ctx := c.Request.Context()
		latestRun, err = h.backups.LatestRun(ctx)
		if err != nil {
			writeBackupError(c, err)
			return
		}
		latestSuccess, err = h.backups.LatestSuccessfulRun(ctx)
		if err != nil {
			writeBackupError(c, err)
			return
		}
		recent, err = h.backups.ListRecentRuns(ctx, maxOperatorBackupRuns)
		if err != nil {
			writeBackupError(c, err)
			return
		}
	}

	recentResponses := make([]backupRunResponse, 0, len(recent))
	for _, record := range recent {
		recentResponses = append(recentResponses, newBackupRunResponse(record))
	}

	var latestResp *backupRunResponse
	if latestRun != nil {
		mapped := newBackupRunResponse(*latestRun)
		latestResp = &mapped
	}
	var latestSuccessAt *time.Time
	if latestSuccess != nil {
		ts := latestSuccess.CompletedAt.UTC()
		latestSuccessAt = &ts
	}

	interval := backupCfg.ScheduleInterval
	if interval <= 0 {
		interval = config.DefaultBackupScheduleInterval
	}

	now := time.Now().UTC()
	if h.now != nil {
		now = h.now().UTC()
	}

	response.Success(c, backupsStatusResponse{
		Enabled: backupCfg.Enabled,
		Status:  backupcap.EvaluateHealth(backupCfg.Enabled, interval, latestRun, latestSuccess, now),
		Storage: backupStorageResponse{
			EndpointHost: backupCfg.EndpointHost(),
			Region:       backupCfg.Region,
			Bucket:       backupCfg.Bucket,
			Prefix:       backupCfg.Prefix,
		},
		Encryption:       backupcap.EncryptionAlgorithm,
		ScheduleInterval: interval.String(),
		Retention: backupRetentionResponse{
			Daily:  backupCfg.RetentionDaily,
			Weekly: backupCfg.RetentionWeekly,
		},
		LatestRun:          latestResp,
		LatestSuccessfulAt: latestSuccessAt,
		RecentRuns:         recentResponses,
	})
}

func writeBackupError(c *gin.Context, err error) {
	if err != nil {
		writeError(c, "Load backup status failed", domain.ErrServiceUnavailable)
		return
	}
	response.AbortWithCode(c, http.StatusServiceUnavailable, response.ErrorCodeServiceUnavailable, "Service unavailable")
}

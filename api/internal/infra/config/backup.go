package config

import (
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"time"
)

const (
	// DefaultBackupRegion matches the existing S3-compatible object storage default.
	DefaultBackupRegion = "auto"
	// DefaultBackupPrefix keeps encrypted backup objects under a dedicated bucket prefix.
	DefaultBackupPrefix = "zmail-backups"
	// DefaultBackupRetentionDaily keeps seven daily UTC snapshots.
	DefaultBackupRetentionDaily = 7
	// DefaultBackupRetentionWeekly keeps four weekly ISO-week snapshots.
	DefaultBackupRetentionWeekly = 4
	// DefaultBackupScheduleInterval runs scheduled backups once per day.
	DefaultBackupScheduleInterval = 24 * time.Hour
	// DefaultBackupRequestTimeout bounds a single S3 upload/download request.
	DefaultBackupRequestTimeout = 5 * time.Minute

	maxBackupRetentionDaily   = 365
	maxBackupRetentionWeekly  = 104
	minBackupScheduleInterval = 5 * time.Minute
	maxBackupScheduleInterval = 168 * time.Hour
	minBackupRequestTimeout   = 5 * time.Second
	maxBackupRequestTimeout   = time.Hour
	minBackupEncryptionKeyLen = 32
)

// BackupConfig configures scheduled encrypted offsite backups to S3-compatible object storage.
// Credential and encryption key fields are excluded from JSON serialization and structured logs.
type BackupConfig struct {
	Enabled          bool
	Endpoint         string
	Region           string
	Bucket           string
	Prefix           string
	AccessKeyID      string `json:"-"`
	SecretAccessKey  string `json:"-"`
	EncryptionKey    string `json:"-"`
	AttachmentsDir   string
	RetentionDaily   int
	RetentionWeekly  int
	ScheduleInterval time.Duration
	RequestTimeout   time.Duration
}

// EndpointHost returns only the host (and port if present) of the configured S3 endpoint,
// suitable for operator status views without exposing credentials or paths.
func (c BackupConfig) EndpointHost() string {
	parsed, err := url.Parse(strings.TrimSpace(c.Endpoint))
	if err != nil {
		return ""
	}
	return parsed.Host
}

// EffectiveAttachmentsDir returns the configured local attachments directory, falling back to
// OBJECT_STORAGE_LOCAL_ROOT when the local object storage driver is active.
func (c BackupConfig) EffectiveAttachmentsDir(obj ObjectStorageConfig) string {
	dir, _ := c.ResolveAttachmentsDir(obj)
	return dir
}

// ResolveAttachmentsDir returns the effective local attachments directory and whether it was
// explicitly configured via BACKUP_ATTACHMENTS_DIR (explicit=true) rather than implicitly derived
// from OBJECT_STORAGE_LOCAL_ROOT (explicit=false).
func (c BackupConfig) ResolveAttachmentsDir(obj ObjectStorageConfig) (dir string, explicit bool) {
	if trimmed := strings.TrimSpace(c.AttachmentsDir); trimmed != "" {
		return trimmed, true
	}
	if strings.EqualFold(strings.TrimSpace(obj.Driver), "local") {
		return strings.TrimSpace(obj.LocalRoot), false
	}
	return "", false
}

// LogValue redacts credentials and the client-side encryption key if BackupConfig is ever logged.
func (c BackupConfig) LogValue() slog.Value {
	return slog.GroupValue(
		slog.Bool("enabled", c.Enabled),
		slog.String("endpoint_host", c.EndpointHost()),
		slog.String("region", c.Region),
		slog.String("bucket", c.Bucket),
		slog.String("prefix", c.Prefix),
		slog.Int("retention_daily", c.RetentionDaily),
		slog.Int("retention_weekly", c.RetentionWeekly),
		slog.Duration("schedule_interval", c.ScheduleInterval),
		slog.Duration("request_timeout", c.RequestTimeout),
	)
}

func validateBackupConfig(c BackupConfig, production bool) error {
	if c == (BackupConfig{}) {
		return nil
	}
	if c.RetentionDaily != 0 && (c.RetentionDaily < 1 || c.RetentionDaily > maxBackupRetentionDaily) {
		return fmt.Errorf("BACKUP_RETENTION_DAILY must be between 1 and %d", maxBackupRetentionDaily)
	}
	if c.RetentionWeekly < 0 || c.RetentionWeekly > maxBackupRetentionWeekly {
		return fmt.Errorf("BACKUP_RETENTION_WEEKLY must be between 0 and %d", maxBackupRetentionWeekly)
	}
	if c.ScheduleInterval != 0 && (c.ScheduleInterval < minBackupScheduleInterval || c.ScheduleInterval > maxBackupScheduleInterval) {
		return fmt.Errorf("BACKUP_SCHEDULE_INTERVAL must be between %s and %s", minBackupScheduleInterval, maxBackupScheduleInterval)
	}
	if c.RequestTimeout != 0 && (c.RequestTimeout < minBackupRequestTimeout || c.RequestTimeout > maxBackupRequestTimeout) {
		return fmt.Errorf("BACKUP_REQUEST_TIMEOUT must be between %s and %s", minBackupRequestTimeout, maxBackupRequestTimeout)
	}
	if err := validateBackupPrefix(c.Prefix); err != nil {
		return err
	}
	if !c.Enabled {
		return nil
	}
	if c.RetentionDaily < 1 {
		return fmt.Errorf("BACKUP_RETENTION_DAILY must be between 1 and %d when backups are enabled", maxBackupRetentionDaily)
	}
	if c.ScheduleInterval <= 0 {
		return fmt.Errorf("BACKUP_SCHEDULE_INTERVAL must be between %s and %s when backups are enabled", minBackupScheduleInterval, maxBackupScheduleInterval)
	}
	if c.RequestTimeout <= 0 {
		return fmt.Errorf("BACKUP_REQUEST_TIMEOUT must be between %s and %s when backups are enabled", minBackupRequestTimeout, maxBackupRequestTimeout)
	}
	endpoint, err := url.Parse(strings.TrimSpace(c.Endpoint))
	if err != nil || endpoint.Host == "" || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.Fragment != "" || (endpoint.Path != "" && endpoint.Path != "/") {
		return fmt.Errorf("BACKUP_ENDPOINT must be an absolute http or https origin without credentials, path, query, or fragment")
	}
	if endpoint.Scheme != "https" && endpoint.Scheme != "http" {
		return fmt.Errorf("BACKUP_ENDPOINT must use http or https")
	}
	if production && endpoint.Scheme != "https" {
		return fmt.Errorf("BACKUP_ENDPOINT must use https in production")
	}
	if strings.TrimSpace(c.Region) == "" {
		return fmt.Errorf("BACKUP_REGION is required when backups are enabled")
	}
	if strings.TrimSpace(c.Bucket) == "" {
		return fmt.Errorf("BACKUP_BUCKET is required when backups are enabled")
	}
	if strings.TrimSpace(c.AccessKeyID) == "" {
		return fmt.Errorf("BACKUP_ACCESS_KEY_ID is required when backups are enabled")
	}
	if strings.TrimSpace(c.SecretAccessKey) == "" {
		return fmt.Errorf("BACKUP_SECRET_ACCESS_KEY is required when backups are enabled")
	}
	if len(strings.TrimSpace(c.EncryptionKey)) < minBackupEncryptionKeyLen {
		return fmt.Errorf("BACKUP_ENCRYPTION_KEY must be at least %d characters when backups are enabled", minBackupEncryptionKeyLen)
	}
	return nil
}

func validateBackupPrefix(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	if strings.HasPrefix(trimmed, "/") || strings.Contains(trimmed, "\\") {
		return fmt.Errorf("BACKUP_PREFIX must be a relative object prefix without leading slash or backslashes")
	}
	for _, segment := range strings.Split(trimmed, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return fmt.Errorf("BACKUP_PREFIX contains an invalid path segment")
		}
	}
	return nil
}

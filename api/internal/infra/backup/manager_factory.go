package backup

import (
	"errors"
	"strings"

	"gorm.io/gorm"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

// NewManagerFromConfig assembles a full backup Manager (dump, inspect, upload, retention, record)
// from the typed application configuration and an active database connection.
func NewManagerFromConfig(
	cfg *config.Config,
	db *gorm.DB,
	attachmentsDirOverride string,
) (*backupcap.Manager, error) {
	if cfg == nil {
		return nil, errors.New("backup: configuration is required")
	}
	if !cfg.Backup.Enabled {
		return nil, errors.New("backup: offsite backups are disabled (set BACKUP_ENABLED=true)")
	}
	if !cfg.Database.Enabled {
		return nil, errors.New("backup: database must be enabled to run offsite backups")
	}

	store, err := NewS3Store(cfg.Backup)
	if err != nil {
		return nil, err
	}

	pgTool := NewPGTool(cfg.Database, db)

	var recorder backupcap.RunRecorder
	if db != nil {
		recorder = NewRepository(db)
	}

	mgrCfg := buildManagerConfig(cfg, attachmentsDirOverride)
	if db != nil {
		mgrCfg.Locker = NewPGAdvisoryLocker(db)
	}
	return backupcap.NewManager(mgrCfg, store, pgTool, pgTool, pgTool, recorder)
}

// NewRestoreManagerFromConfig assembles a backup Manager suitable for listing, verifying, and
// restoring offsite backups into a fresh target database without requiring the backup_runs table
// or a GORM connection.
func NewRestoreManagerFromConfig(
	cfg *config.Config,
	attachmentsDirOverride string,
) (*backupcap.Manager, error) {
	if cfg == nil {
		return nil, errors.New("backup: configuration is required")
	}

	store, err := NewS3Store(cfg.Backup)
	if err != nil {
		return nil, err
	}

	var restorer backupcap.DatabaseRestorer
	if cfg.Database.Enabled {
		restorer = NewPGTool(cfg.Database, nil)
	}

	mgrCfg := buildManagerConfig(cfg, attachmentsDirOverride)
	return backupcap.NewManager(mgrCfg, store, nil, restorer, nil, nil)
}

func buildManagerConfig(cfg *config.Config, attachmentsDirOverride string) backupcap.Config {
	attachmentsDir := strings.TrimSpace(attachmentsDirOverride)
	requireAttachmentsDir := attachmentsDir != ""
	if attachmentsDir == "" {
		attachmentsDir, requireAttachmentsDir = cfg.Backup.ResolveAttachmentsDir(cfg.ObjectStorage)
	}

	daily := cfg.Backup.RetentionDaily
	if daily < 1 {
		daily = config.DefaultBackupRetentionDaily
	}
	weekly := cfg.Backup.RetentionWeekly
	if weekly < 0 {
		weekly = 0
	}

	return backupcap.Config{
		Prefix:        cfg.Backup.Prefix,
		EncryptionKey: []byte(strings.TrimSpace(cfg.Backup.EncryptionKey)),
		Retention: backupcap.RetentionPolicy{
			Daily:  daily,
			Weekly: weekly,
		},
		AttachmentsDir:        attachmentsDir,
		RequireAttachmentsDir: requireAttachmentsDir,
	}
}

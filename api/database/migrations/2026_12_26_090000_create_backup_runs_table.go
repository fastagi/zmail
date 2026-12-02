package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2026_12_26_090000_create_backup_runs_table", &createBackupRunsTable{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type createBackupRunsTable struct {
	migration.BaseMigration
}

// Up creates the backup_runs table that records each scheduled or manual offsite backup attempt so
// operators can inspect backup health and recent runs without touching object storage credentials.
func (m *createBackupRunsTable) Up(db *gorm.DB) error {
	return execStatements(db,
		`CREATE TABLE backup_runs (
			id bigserial PRIMARY KEY,
			backup_id varchar(64) NOT NULL,
			status varchar(16) NOT NULL,
			trigger varchar(16) NOT NULL DEFAULT 'scheduled',
			storage_key varchar(512) NOT NULL DEFAULT '',
			encryption varchar(32) NOT NULL DEFAULT 'aes-256-gcm',
			size_bytes bigint NOT NULL DEFAULT 0,
			database_bytes bigint NOT NULL DEFAULT 0,
			attachments_bytes bigint NOT NULL DEFAULT 0,
			attachment_count integer NOT NULL DEFAULT 0,
			ciphertext_sha256 varchar(64) NOT NULL DEFAULT '',
			pruned_count integer NOT NULL DEFAULT 0,
			error_summary text NOT NULL DEFAULT '',
			started_at timestamptz NOT NULL,
			completed_at timestamptz NOT NULL,
			duration_ms bigint NOT NULL DEFAULT 0,
			CONSTRAINT chk_backup_runs_status CHECK (status IN ('succeeded', 'failed')),
			CONSTRAINT chk_backup_runs_trigger CHECK (trigger IN ('scheduled', 'manual')),
			CONSTRAINT chk_backup_runs_sizes CHECK (size_bytes >= 0 AND database_bytes >= 0 AND attachments_bytes >= 0 AND attachment_count >= 0 AND pruned_count >= 0 AND duration_ms >= 0)
		)`,
		`CREATE INDEX idx_backup_runs_completed_at ON backup_runs (completed_at DESC)`,
		`CREATE INDEX idx_backup_runs_status_completed_at ON backup_runs (status, completed_at DESC)`,
	)
}

// Down drops the backup_runs table.
func (m *createBackupRunsTable) Down(db *gorm.DB) error {
	return execStatements(db, `DROP TABLE IF EXISTS backup_runs`)
}

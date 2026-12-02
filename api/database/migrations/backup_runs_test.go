package migrations

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testplatform "github.com/fastagi/zmail/api/internal/infra/testing"
)

func TestCreateBackupRunsTableUpDownAndConstraints(t *testing.T) {
	db := testplatform.OpenPostgres(t, nil)
	m := &createBackupRunsTable{}

	require.NoError(t, m.Up(db))

	require.NoError(t, db.Exec(`
		INSERT INTO backup_runs (
			backup_id, status, trigger, storage_key, encryption,
			size_bytes, database_bytes, attachments_bytes, attachment_count,
			ciphertext_sha256, pruned_count, error_summary, started_at, completed_at, duration_ms
		) VALUES (
			'20261202T030000Z-abc12345', 'succeeded', 'scheduled', 'zmail-backups/backups/20261202T030000Z-abc12345/bundle.tar.gz.enc', 'aes-256-gcm',
			1024, 800, 224, 2,
			'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 1, '', now(), now(), 420
		)
	`).Error)

	// Invalid status rejected by check constraint.
	assert.Error(t, db.Exec(`
		INSERT INTO backup_runs (backup_id, status, trigger, started_at, completed_at)
		VALUES ('bad-status', 'pending', 'scheduled', now(), now())
	`).Error)

	// Invalid trigger rejected by check constraint.
	assert.Error(t, db.Exec(`
		INSERT INTO backup_runs (backup_id, status, trigger, started_at, completed_at)
		VALUES ('bad-trigger', 'failed', 'cron', now(), now())
	`).Error)

	// Negative byte count rejected by check constraint.
	assert.Error(t, db.Exec(`
		INSERT INTO backup_runs (backup_id, status, trigger, size_bytes, started_at, completed_at)
		VALUES ('bad-size', 'failed', 'manual', -1, now(), now())
	`).Error)

	require.NoError(t, m.Down(db))

	var count int64
	require.NoError(t, db.Raw(`
		SELECT COUNT(*) FROM information_schema.tables
		WHERE table_schema = current_schema() AND table_name = 'backup_runs'
	`).Scan(&count).Error)
	assert.Equal(t, int64(0), count)
}

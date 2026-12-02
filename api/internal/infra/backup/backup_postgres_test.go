package backup

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/database/migrations"
	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/database"
	"github.com/fastagi/zmail/api/internal/infra/migration"
	testplatform "github.com/fastagi/zmail/api/internal/infra/testing"
)

func TestBackupAndRestoreEndToEnd_Postgres(t *testing.T) {
	srcDBCfg := testplatform.CreatePostgresDatabase(t)
	dstDBCfg := testplatform.CreatePostgresDatabase(t)

	srcDB := openTestDB(t, srcDBCfg)
	runAllMigrations(t, srcDB)

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	// Insert realistic rows across core application tables.
	var userID int64
	require.NoError(t, srcDB.Raw(`
		INSERT INTO users (username, password, email, nickname, status, created_at, updated_at)
		VALUES (?, ?, ?, ?, 1, ?, ?)
		RETURNING id
	`, "backup_alice", "$2a$10$hashplaceholder", "backup-alice@example.test", "Alice", now, now).Scan(&userID).Error)
	require.Positive(t, userID)

	var orgID int64
	require.NoError(t, srcDB.Raw(`
		INSERT INTO organizations (name, slug, created_by, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?)
		RETURNING id
	`, "Backup Test Org", "backup-test-org", userID, now, now).Scan(&orgID).Error)
	require.Positive(t, orgID)

	var mailboxID int64
	require.NoError(t, srcDB.Raw(`
		INSERT INTO mailboxes (created_by, organization_id, address, display_name, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		RETURNING id
	`, userID, orgID, "inbox@backup-test-org.example", "Primary Inbox", now, now).Scan(&mailboxID).Error)
	require.Positive(t, mailboxID)

	var messageID int64
	require.NoError(t, srcDB.Raw(`
		INSERT INTO mail_messages (
			mailbox_id, direction, status, from_address, to_addresses,
			subject, text_body, attachment_count, created_at, updated_at
		)
		VALUES (?, 'inbound', 'received', ?, ?, ?, ?, 1, ?, ?)
		RETURNING id
	`, mailboxID, "sender@external.example", `["inbox@backup-test-org.example"]`,
		"Quarterly Board Packet", "Confidential backup verification body", now, now).Scan(&messageID).Error)
	require.Positive(t, messageID)

	dbAttachmentBytes := append([]byte("%PDF-1.7\x00\xff\xfeBOARD-DECK-PAYLOAD-"), bytes.Repeat([]byte("ZMAIL"), 256)...)
	dbAttachmentSum := sha256.Sum256(dbAttachmentBytes)
	expectedDBAttachmentSHA := hex.EncodeToString(dbAttachmentSum[:])

	var attachmentID int64
	require.NoError(t, srcDB.Raw(`
		INSERT INTO mail_attachments (message_id, filename, content_type, size, content, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
		RETURNING id
	`, messageID, "board-deck.pdf", "application/pdf", int64(len(dbAttachmentBytes)), dbAttachmentBytes, now).Scan(&attachmentID).Error)
	require.Positive(t, attachmentID)

	localAssetContent := append([]byte("\x89PNG\r\n\x1a\nLOCAL-ATTACHMENT-PAYLOAD-"), bytes.Repeat([]byte("ASSET"), 128)...)
	localAssetSum := sha256.Sum256(localAssetContent)
	expectedLocalFileSHA := hex.EncodeToString(localAssetSum[:])

	require.NoError(t, srcDB.Exec(`
		INSERT INTO assets (
			id, user_id, idempotency_key, request_hash, original_name, media_type,
			size_bytes, status, staging_key, object_key, checksum_sha256,
			pending_expires_at, ready_at, created_at, updated_at
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, ?)
	`, "11111111-1111-1111-1111-111111111111", userID, "idem-backup-asset-1",
		expectedLocalFileSHA, "quarterly-chart.png", "image/png", int64(len(localAssetContent)),
		"staging/nested/quarterly-chart.png", "nested/quarterly-chart.png", expectedLocalFileSHA,
		now.Add(time.Hour), now, now, now).Error)

	attachmentsSrcDir := t.TempDir()
	localFilePath := filepath.Join(attachmentsSrcDir, "nested", "quarterly-chart.png")
	require.NoError(t, os.MkdirAll(filepath.Dir(localFilePath), 0o700))
	require.NoError(t, os.WriteFile(localFilePath, localAssetContent, 0o600))

	fakeS3 := newFakeS3Server(t, "zmail-backups-e2e")
	encryptionKey := "0123456789abcdef0123456789abcdef-master-key"

	backupCfg := config.BackupConfig{
		Enabled:          true,
		Endpoint:         fakeS3.URL(),
		Region:           "auto",
		Bucket:           "zmail-backups-e2e",
		Prefix:           "zmail-e2e",
		AccessKeyID:      "e2e-access-key",
		SecretAccessKey:  "e2e-secret-key",
		EncryptionKey:    encryptionKey,
		AttachmentsDir:   attachmentsSrcDir,
		RetentionDaily:   2,
		RetentionWeekly:  1,
		ScheduleInterval: 24 * time.Hour,
		RequestTimeout:   30 * time.Second,
	}

	srcCfg := &config.Config{
		App:      config.AppConfig{Name: "zmail-test", Env: "test"},
		Database: srcDBCfg,
		Backup:   backupCfg,
	}

	// Capture source snapshot before Backup() writes the backup_runs row.
	srcTool := NewPGTool(srcDBCfg, srcDB)
	srcSnapshotBefore, err := srcTool.Inspect(ctx)
	require.NoError(t, err)
	require.Greater(t, srcSnapshotBefore.TableCounts["users"], int64(0))
	require.Equal(t, int64(1), srcSnapshotBefore.TableCounts["organizations"])
	require.Equal(t, int64(1), srcSnapshotBefore.TableCounts["mailboxes"])
	require.Equal(t, int64(1), srcSnapshotBefore.TableCounts["mail_messages"])
	require.Equal(t, int64(1), srcSnapshotBefore.TableCounts["mail_attachments"])
	require.Equal(t, int64(1), srcSnapshotBefore.TableCounts["assets"])
	require.Equal(t, 1, srcSnapshotBefore.AttachmentCount)
	require.Equal(t, int64(len(dbAttachmentBytes)), srcSnapshotBefore.AttachmentBytes)

	mgr, err := NewManagerFromConfig(srcCfg, srcDB, "")
	require.NoError(t, err)

	run, err := mgr.Backup(ctx, backupcap.BackupOptions{Trigger: backupcap.TriggerManual})
	require.NoError(t, err)
	assert.Equal(t, backupcap.RunStatusSucceeded, run.Status)
	assert.NotEmpty(t, run.BackupID)
	assert.NotEmpty(t, run.StorageKey)
	assert.Greater(t, run.SizeBytes, int64(0))
	assert.Greater(t, run.DatabaseBytes, int64(0))
	assert.Equal(t, 1, run.AttachmentCount)
	assert.Equal(t, int64(len(localAssetContent)), run.AttachmentsBytes)
	assert.NotEmpty(t, run.CiphertextSHA256)

	// Verify encrypted object in S3 does not contain any plaintext data or attachment bytes.
	rawBundle, ok := fakeS3.RawObject(run.StorageKey)
	require.True(t, ok, "encrypted bundle object must exist in S3")
	assert.False(t, bytes.Contains(rawBundle, []byte("backup-alice@example.test")))
	assert.False(t, bytes.Contains(rawBundle, []byte("Quarterly Board Packet")))
	assert.False(t, bytes.Contains(rawBundle, []byte("board-deck.pdf")))
	assert.False(t, bytes.Contains(rawBundle, []byte("BOARD-DECK-PAYLOAD")))
	assert.False(t, bytes.Contains(rawBundle, []byte("LOCAL-ATTACHMENT-PAYLOAD")))
	assert.False(t, bytes.Contains(rawBundle, dbAttachmentBytes))
	assert.False(t, bytes.Contains(rawBundle, localAssetContent))

	// Verify backup_runs table recorded the succeeded run.
	repo := NewRepository(srcDB)
	latest, err := repo.LatestRun(ctx)
	require.NoError(t, err)
	require.NotNil(t, latest)
	assert.Equal(t, run.BackupID, latest.BackupID)
	assert.Equal(t, backupcap.RunStatusSucceeded, latest.Status)
	assert.Equal(t, backupcap.TriggerManual, latest.Trigger)

	latestSuccess, err := repo.LatestSuccessfulRun(ctx)
	require.NoError(t, err)
	require.NotNil(t, latestSuccess)
	assert.Equal(t, run.BackupID, latestSuccess.BackupID)

	recent, err := repo.ListRecentRuns(ctx, 10)
	require.NoError(t, err)
	require.Len(t, recent, 1)
	assert.Equal(t, run.BackupID, recent[0].BackupID)

	// Wrong encryption key must fail restore.
	wrongKeyCfg := &config.Config{
		App:      config.AppConfig{Name: "zmail-test", Env: "test"},
		Database: dstDBCfg,
		Backup:   backupCfg,
	}
	wrongKeyCfg.Backup.EncryptionKey = "fedcba9876543210fedcba9876543210-wrong-key"
	wrongKeyMgr, err := NewRestoreManagerFromConfig(wrongKeyCfg, t.TempDir())
	require.NoError(t, err)
	_, err = wrongKeyMgr.Restore(ctx, backupcap.RestoreOptions{
		BackupID:   run.BackupID,
		VerifyOnly: true,
	})
	require.Error(t, err)
	assert.ErrorIs(t, err, backupcap.ErrDecryptFailed)

	// 1-byte tampered ciphertext must fail restore.
	tampered := append([]byte(nil), rawBundle...)
	tampered[len(tampered)/2] ^= 0x01
	fakeS3.OverwriteObject(run.StorageKey, tampered)

	attachmentsDstDir := t.TempDir()
	dstCfg := &config.Config{
		App:      config.AppConfig{Name: "zmail-test", Env: "test"},
		Database: dstDBCfg,
		Backup:   backupCfg,
	}
	dstCfg.Backup.AttachmentsDir = attachmentsDstDir

	restoreMgr, err := NewRestoreManagerFromConfig(dstCfg, "")
	require.NoError(t, err)
	_, err = restoreMgr.Restore(ctx, backupcap.RestoreOptions{
		BackupID:   run.BackupID,
		VerifyOnly: true,
	})
	require.Error(t, err)
	assert.ErrorIs(t, err, backupcap.ErrChecksumMismatch)

	// Restore untampered ciphertext in fake S3 and perform full restore into empty target DB.
	fakeS3.OverwriteObject(run.StorageKey, rawBundle)

	restoreResult, err := restoreMgr.Restore(ctx, backupcap.RestoreOptions{
		BackupID: run.BackupID,
	})
	require.NoError(t, err)
	assert.Equal(t, run.BackupID, restoreResult.BackupID)
	assert.False(t, restoreResult.VerifiedOnly)
	assert.Equal(t, 1, restoreResult.RestoredAttachments)

	// Open restored target DB and verify every migrated table row count matches source DB.
	dstDB := openTestDB(t, dstDBCfg)
	dstTool := NewPGTool(dstDBCfg, dstDB)
	dstSnapshot, err := dstTool.Inspect(ctx)
	require.NoError(t, err)

	for table, expectedCount := range srcSnapshotBefore.TableCounts {
		if table == "backup_runs" {
			continue
		}
		actualCount, exists := dstSnapshot.TableCounts[table]
		assert.True(t, exists, "restored DB missing table %q", table)
		assert.Equal(t, expectedCount, actualCount, "row count mismatch on table %q", table)
	}
	assert.Equal(t, srcSnapshotBefore.AttachmentCount, dstSnapshot.AttachmentCount)
	assert.Equal(t, srcSnapshotBefore.AttachmentBytes, dstSnapshot.AttachmentBytes)
	assert.Equal(t, srcSnapshotBefore.AttachmentChecksums, dstSnapshot.AttachmentChecksums)
	assert.NotEmpty(t, dstSnapshot.AttachmentChecksums["mail_attachments:aggregate"], "aggregate attachment digest must be computed server-side")

	// Verify documented runbook SQL verification queries work verbatim on restored database.
	var runbookAttachmentRows int64
	var runbookAttachmentBytes int64
	require.NoError(t, dstDB.Raw(`SELECT count(*), coalesce(sum(size), 0) FROM mail_attachments`).Row().Scan(&runbookAttachmentRows, &runbookAttachmentBytes))
	assert.Equal(t, int64(1), runbookAttachmentRows)
	assert.Equal(t, int64(len(dbAttachmentBytes)), runbookAttachmentBytes)
	var runbookMigrationsCount int64
	require.NoError(t, dstDB.Raw(`SELECT count(*) FROM migrations`).Row().Scan(&runbookMigrationsCount))
	assert.Greater(t, runbookMigrationsCount, int64(0))

	// Non-empty target DB must be refused when Force is false, leaving existing sentinel row untouched.
	require.NoError(t, dstDB.Exec(`CREATE TABLE restore_guard_sentinel (id integer PRIMARY KEY)`).Error)
	require.NoError(t, dstDB.Exec(`INSERT INTO restore_guard_sentinel (id) VALUES (42)`).Error)

	_, err = restoreMgr.Restore(ctx, backupcap.RestoreOptions{
		BackupID: run.BackupID,
		Force:    false,
	})
	require.Error(t, err)
	assert.ErrorIs(t, err, backupcap.ErrTargetDatabaseNotEmpty)

	var sentinelID int
	require.NoError(t, dstDB.Raw(`SELECT id FROM restore_guard_sentinel WHERE id = 42`).Row().Scan(&sentinelID))
	assert.Equal(t, 42, sentinelID)

	// Explicitly passing Force: true overwrites the non-empty target DB cleanly.
	forceResult, err := restoreMgr.Restore(ctx, backupcap.RestoreOptions{
		BackupID: run.BackupID,
		Force:    true,
	})
	require.NoError(t, err)
	assert.Equal(t, run.BackupID, forceResult.BackupID)

	// Read mail_attachments.content directly from restored target DB and verify exact SHA-256.
	var restoredDBContent []byte
	require.NoError(t, dstDB.Raw(`SELECT content FROM mail_attachments WHERE id = ?`, attachmentID).Row().Scan(&restoredDBContent))
	gotDBSum := sha256.Sum256(restoredDBContent)
	assert.Equal(t, expectedDBAttachmentSHA, hex.EncodeToString(gotDBSum[:]))

	// Read restored local attachment file and verify exact SHA-256.
	restoredFilePath := filepath.Join(attachmentsDstDir, "nested", "quarterly-chart.png")
	_, gotFileSHA, err := backupcap.FileSHA256(restoredFilePath)
	require.NoError(t, err)
	assert.Equal(t, expectedLocalFileSHA, gotFileSHA)

	// Exercise retention policy (Daily: 2, Weekly: 1) across multiple dated backups in S3.
	retentionS3 := newFakeS3Server(t, "zmail-backups-retention")
	retCfg := backupCfg
	retCfg.Endpoint = retentionS3.URL()
	retCfg.Bucket = "zmail-backups-retention"
	retCfg.Prefix = "ret-test"
	retStore, err := NewS3Store(retCfg)
	require.NoError(t, err)

	// 5 dated backups across 3 ISO weeks:
	//   W1: 2026-01-05
	//   W2: 2026-01-12
	//   W3: 2026-01-19, 2026-01-20, 2026-01-21
	// With Daily=2, Weekly=1:
	//   - Daily keeps 2026-01-21 and 2026-01-20.
	//   - Weekly keeps ISO week 2026-W04 (2026-01-21).
	//   - 2026-01-05, 2026-01-12, and 2026-01-19 must be pruned from S3!
	dates := []time.Time{
		time.Date(2026, 1, 5, 3, 0, 0, 0, time.UTC),
		time.Date(2026, 1, 12, 3, 0, 0, 0, time.UTC),
		time.Date(2026, 1, 19, 3, 0, 0, 0, time.UTC),
		time.Date(2026, 1, 20, 3, 0, 0, 0, time.UTC),
		time.Date(2026, 1, 21, 3, 0, 0, 0, time.UTC),
	}

	var currentClock time.Time
	retMgr, err := backupcap.NewManager(
		backupcap.Config{
			Prefix:         "ret-test",
			EncryptionKey:  []byte(encryptionKey),
			Retention:      backupcap.RetentionPolicy{Daily: 2, Weekly: 1},
			AttachmentsDir: attachmentsSrcDir,
			Now:            func() time.Time { return currentClock },
		},
		retStore,
		srcTool,
		dstTool,
		srcTool,
		nil,
	)
	require.NoError(t, err)

	createdIDs := make([]string, 0, len(dates))
	for _, ts := range dates {
		currentClock = ts
		r, runErr := retMgr.Backup(ctx, backupcap.BackupOptions{Trigger: backupcap.TriggerScheduled})
		require.NoError(t, runErr)
		createdIDs = append(createdIDs, r.BackupID)
	}

	remaining, err := retMgr.ListBackups(ctx)
	require.NoError(t, err)
	require.Len(t, remaining, 2)
	assert.Equal(t, createdIDs[4], remaining[0].BackupID)
	assert.Equal(t, createdIDs[3], remaining[1].BackupID)

	// Confirm pruned bundles and metadata objects were actually deleted from S3.
	s3Keys := retentionS3.Keys()
	assert.Len(t, s3Keys, 4, "2 kept backups * (bundle + metadata) = 4 S3 objects")
	for _, prunedID := range createdIDs[:3] {
		for _, key := range s3Keys {
			assert.NotContains(t, key, prunedID, "pruned backup %s must be removed from S3", prunedID)
		}
	}
}

func TestPGAdvisoryLockerPreventsOverlap_Postgres(t *testing.T) {
	dbCfg := testplatform.CreatePostgresDatabase(t)
	db := openTestDB(t, dbCfg)
	locker := NewPGAdvisoryLocker(db)
	ctx := context.Background()

	release1, err := locker.Acquire(ctx)
	require.NoError(t, err)

	// A concurrent second Acquire must fail immediately with ErrBackupInProgress.
	release2, err := locker.Acquire(ctx)
	require.Error(t, err)
	assert.ErrorIs(t, err, backupcap.ErrBackupInProgress)
	assert.Nil(t, release2)

	// After releasing the first lock, a subsequent Acquire succeeds cleanly.
	require.NoError(t, release1())

	release3, err := locker.Acquire(ctx)
	require.NoError(t, err)
	require.NoError(t, release3())
}

func openTestDB(t *testing.T, dbCfg config.DatabaseConfig) *gorm.DB {
	t.Helper()
	db, err := database.NewDB(&config.Config{
		App:      config.AppConfig{Name: "zmail-test", Env: "test"},
		Database: dbCfg,
	})
	require.NoError(t, err)
	require.NotNil(t, db)
	t.Cleanup(func() {
		sqlDB, sqlErr := db.DB()
		if sqlErr == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

func runAllMigrations(t *testing.T, db *gorm.DB) {
	t.Helper()
	migrator := migration.NewMigrator(migration.NewDatabaseRepository(db, "migrations"), db, nil)
	migrator.RegisterMany(migrations.All())
	_, err := migrator.Run(migration.MigratorOptions{})
	require.NoError(t, err)
}

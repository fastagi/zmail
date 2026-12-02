package backup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"

	"gorm.io/gorm"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
)

// backupAdvisoryLockKey is a fixed 64-bit PostgreSQL advisory lock key ("zmailbkp" in ASCII)
// used to serialize concurrent backup:run and backup:work executions against the same database.
const backupAdvisoryLockKey int64 = 0x7a6d61696c626b70

// PGAdvisoryLocker implements backup.Locker using a session-scoped PostgreSQL advisory lock held
// on a dedicated sql.Conn for the duration of a backup run.
type PGAdvisoryLocker struct {
	db      *gorm.DB
	lockKey int64
}

var _ backupcap.Locker = (*PGAdvisoryLocker)(nil)

// NewPGAdvisoryLocker creates a PostgreSQL advisory locker for backup serialization.
// Returns nil when db is nil.
func NewPGAdvisoryLocker(db *gorm.DB) *PGAdvisoryLocker {
	if db == nil {
		return nil
	}
	return &PGAdvisoryLocker{
		db:      db,
		lockKey: backupAdvisoryLockKey,
	}
}

// Acquire tries to obtain the session-level PostgreSQL advisory lock without blocking.
// If another backup already holds the lock, it returns backup.ErrBackupInProgress.
func (l *PGAdvisoryLocker) Acquire(ctx context.Context) (func() error, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if l == nil || l.db == nil {
		return nil, ErrDatabaseUnavailable
	}

	sqlDB, err := l.db.DB()
	if err != nil {
		return nil, fmt.Errorf("backup: access sql.DB for advisory lock: %w", err)
	}

	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("backup: open connection for advisory lock: %w", err)
	}

	var acquired bool
	if queryErr := conn.QueryRowContext(ctx, `SELECT pg_try_advisory_lock($1)`, l.lockKey).Scan(&acquired); queryErr != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("backup: acquire advisory lock: %w", queryErr)
	}
	if !acquired {
		_ = conn.Close()
		return nil, backupcap.ErrBackupInProgress
	}

	var once sync.Once
	release := func() error {
		var releaseErr error
		once.Do(func() {
			unlockCtx := context.Background()
			var unlocked bool
			if err := conn.QueryRowContext(unlockCtx, `SELECT pg_advisory_unlock($1)`, l.lockKey).Scan(&unlocked); err != nil {
				releaseErr = errors.Join(releaseErr, fmt.Errorf("backup: release advisory lock: %w", err))
			}
			if closeErr := conn.Close(); closeErr != nil && !errors.Is(closeErr, sql.ErrConnDone) {
				releaseErr = errors.Join(releaseErr, fmt.Errorf("backup: close advisory lock connection: %w", closeErr))
			}
		})
		return releaseErr
	}
	return release, nil
}

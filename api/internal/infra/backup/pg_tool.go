package backup

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"

	"gorm.io/gorm"

	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

const (
	defaultPGDumpBin    = "pg_dump"
	defaultPGRestoreBin = "pg_restore"
	defaultPsqlBin      = "psql"
	maxPGStderrBytes    = 64 * 1024
	maxPGListLineBytes  = 1024 * 1024
)

// PGTool invokes pg_dump and pg_restore and inspects PostgreSQL tables and attachments.
type PGTool struct {
	cfg          config.DatabaseConfig
	db           *gorm.DB
	pgDumpBin    string
	pgRestoreBin string
	psqlBin      string
}

var (
	_ backupcap.DatabaseDumper    = (*PGTool)(nil)
	_ backupcap.DatabaseRestorer  = (*PGTool)(nil)
	_ backupcap.DatabaseInspector = (*PGTool)(nil)
)

// NewPGTool constructs a PostgreSQL backup/restore adapter from the typed database config.
func NewPGTool(cfg config.DatabaseConfig, db *gorm.DB) *PGTool {
	return &PGTool{
		cfg:          cfg,
		db:           db,
		pgDumpBin:    defaultPGDumpBin,
		pgRestoreBin: defaultPGRestoreBin,
		psqlBin:      defaultPsqlBin,
	}
}

// Dump creates a compressed PostgreSQL custom-format archive at dstPath.
// Credentials are supplied strictly via subprocess environment variables.
func (t *PGTool) Dump(ctx context.Context, dstPath string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if strings.TrimSpace(dstPath) == "" {
		return errors.New("backup: dump destination path is required")
	}
	if err := t.validateConnConfig(); err != nil {
		return err
	}

	args := []string{
		"--format=custom",
		"--compress=6",
		"--no-owner",
		"--no-privileges",
		"-h", strings.TrimSpace(t.cfg.Host),
		"-p", strconv.Itoa(t.cfg.Port),
		"-U", strings.TrimSpace(t.cfg.Username),
		"-d", strings.TrimSpace(t.cfg.Name),
		"-f", dstPath,
	}

	cmd := exec.CommandContext(ctx, t.dumpBinary(), args...)
	cmd.Env = t.pgEnv()

	stderr := newLimitedBuffer(maxPGStderrBytes)
	cmd.Stderr = stderr

	if err := cmd.Run(); err != nil {
		return fmt.Errorf("backup: pg_dump failed: %s", t.formatExecError(err, stderr))
	}

	info, err := os.Stat(dstPath)
	if err != nil {
		return fmt.Errorf("backup: stat pg_dump output: %w", err)
	}
	if info.Size() == 0 {
		return errors.New("backup: pg_dump produced an empty archive")
	}
	if err := os.Chmod(dstPath, 0o600); err != nil {
		return fmt.Errorf("backup: secure dump file permissions: %w", err)
	}
	return nil
}

// VerifyDump validates a custom-format PostgreSQL dump via `pg_restore --list` and returns
// the number of TABLE definitions present in the archive.
func (t *PGTool) VerifyDump(ctx context.Context, dumpPath string) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if strings.TrimSpace(dumpPath) == "" {
		return 0, errors.New("backup: dump path is required for verification")
	}

	cmd := exec.CommandContext(ctx, t.restoreBinary(), "--list", dumpPath)
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return 0, fmt.Errorf("backup: attach pg_restore stdout: %w", err)
	}
	stderr := newLimitedBuffer(maxPGStderrBytes)
	cmd.Stderr = stderr

	if err := cmd.Start(); err != nil {
		return 0, fmt.Errorf("backup: start pg_restore --list: %s", t.formatExecError(err, stderr))
	}

	scanner := bufio.NewScanner(stdoutPipe)
	scanner.Buffer(make([]byte, 0, 64*1024), maxPGListLineBytes)

	tableCount := 0
	for scanner.Scan() {
		line := scanner.Text()
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, ";") {
			continue
		}
		if strings.Contains(line, " TABLE ") && !strings.Contains(line, " TABLE DATA ") {
			tableCount++
		}
	}
	scanErr := scanner.Err()
	waitErr := cmd.Wait()

	if waitErr != nil {
		return 0, fmt.Errorf("backup: pg_restore --list failed: %s", t.formatExecError(waitErr, stderr))
	}
	if scanErr != nil {
		return 0, fmt.Errorf("backup: scan pg_restore --list output: %w", scanErr)
	}
	if tableCount < 1 {
		return 0, errors.New("backup: dump archive contains no database tables")
	}
	return tableCount, nil
}

// Restore restores a custom-format PostgreSQL dump into the configured target database.
// Credentials are supplied strictly via subprocess environment variables.
func (t *PGTool) Restore(ctx context.Context, dumpPath string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if strings.TrimSpace(dumpPath) == "" {
		return errors.New("backup: dump path is required for restore")
	}
	if err := t.validateConnConfig(); err != nil {
		return err
	}

	args := []string{
		"--clean",
		"--if-exists",
		"--no-owner",
		"--no-privileges",
		"--exit-on-error",
		"-h", strings.TrimSpace(t.cfg.Host),
		"-p", strconv.Itoa(t.cfg.Port),
		"-U", strings.TrimSpace(t.cfg.Username),
		"-d", strings.TrimSpace(t.cfg.Name),
		dumpPath,
	}

	cmd := exec.CommandContext(ctx, t.restoreBinary(), args...)
	cmd.Env = t.pgEnv()

	stderr := newLimitedBuffer(maxPGStderrBytes)
	cmd.Stderr = stderr

	if err := cmd.Run(); err != nil {
		if strings.Contains(stderr.String(), `unrecognized configuration parameter "transaction_timeout"`) {
			return t.restoreViaPsqlCompat(ctx, dumpPath)
		}
		return fmt.Errorf("backup: pg_restore failed: %s", t.formatExecError(err, stderr))
	}
	return nil
}

// restoreViaPsqlCompat streams SQL from pg_restore into psql with ON_ERROR_STOP=1 while dropping
// only the PG 17+ prologue GUC (`SET transaction_timeout = 0;`) when restoring onto PostgreSQL 16.
func (t *PGTool) restoreViaPsqlCompat(ctx context.Context, dumpPath string) error {
	restoreCmd := exec.CommandContext(ctx, t.restoreBinary(),
		"--clean",
		"--if-exists",
		"--no-owner",
		"--no-privileges",
		"-f", "-",
		dumpPath,
	)
	restoreStderr := newLimitedBuffer(maxPGStderrBytes)
	restoreCmd.Stderr = restoreStderr
	sqlOut, err := restoreCmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("backup: attach pg_restore SQL stream: %w", err)
	}

	psqlCmd := exec.CommandContext(ctx, t.psqlBinary(),
		"--no-psqlrc",
		"-v", "ON_ERROR_STOP=1",
		"-h", strings.TrimSpace(t.cfg.Host),
		"-p", strconv.Itoa(t.cfg.Port),
		"-U", strings.TrimSpace(t.cfg.Username),
		"-d", strings.TrimSpace(t.cfg.Name),
	)
	psqlCmd.Env = t.pgEnv()
	psqlStderr := newLimitedBuffer(maxPGStderrBytes)
	psqlCmd.Stderr = psqlStderr
	psqlCmd.Stdout = io.Discard
	psqlIn, err := psqlCmd.StdinPipe()
	if err != nil {
		return fmt.Errorf("backup: attach psql stdin: %w", err)
	}

	if err := restoreCmd.Start(); err != nil {
		return fmt.Errorf("backup: start pg_restore SQL export: %s", t.formatExecError(err, restoreStderr))
	}
	if err := psqlCmd.Start(); err != nil {
		killAndWait(restoreCmd)
		return fmt.Errorf("backup: start psql restore: %s", t.formatExecError(err, psqlStderr))
	}

	copyErr := filterPG17Prologue(psqlIn, sqlOut)
	closeErr := psqlIn.Close()
	if copyErr != nil {
		// Unblock pg_restore if psql exited early and stopped reading stdin.
		_ = sqlOut.Close()
		killProcess(restoreCmd)
	}
	psqlWaitErr := psqlCmd.Wait()
	restoreWaitErr := restoreCmd.Wait()

	if psqlWaitErr != nil {
		return fmt.Errorf("backup: psql restore failed: %s", t.formatExecError(psqlWaitErr, psqlStderr))
	}
	if copyErr != nil {
		return fmt.Errorf("backup: stream restore SQL: %w", copyErr)
	}
	if closeErr != nil {
		return fmt.Errorf("backup: close psql stdin: %w", closeErr)
	}
	if restoreWaitErr != nil {
		return fmt.Errorf("backup: pg_restore SQL export failed: %s", t.formatExecError(restoreWaitErr, restoreStderr))
	}
	return nil
}

// filterPG17Prologue strips only `SET transaction_timeout = 0;` lines from the header prologue
// before any DDL/DML statement begins, preserving all schema and COPY payloads untouched.
func filterPG17Prologue(dst io.Writer, src io.Reader) error {
	reader := bufio.NewReaderSize(src, 64*1024)
	inPrologue := true
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) > 0 {
			if inPrologue {
				trimmed := strings.TrimSpace(string(line))
				if trimmed == "SET transaction_timeout = 0;" {
					if err == io.EOF {
						return nil
					}
					if err != nil {
						return err
					}
					continue
				}
				if trimmed != "" &&
					!strings.HasPrefix(trimmed, "--") &&
					!strings.HasPrefix(trimmed, "SET ") &&
					!strings.HasPrefix(trimmed, "SELECT pg_catalog.set_config(") &&
					!strings.HasPrefix(trimmed, `\restrict`) {
					inPrologue = false
				}
			}
			if _, writeErr := dst.Write(line); writeErr != nil {
				return writeErr
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

func (t *PGTool) psqlBinary() string {
	if strings.TrimSpace(t.psqlBin) != "" {
		return t.psqlBin
	}
	return defaultPsqlBin
}

func killProcess(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	if err := cmd.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
		return
	}
}

func killAndWait(cmd *exec.Cmd) {
	killProcess(cmd)
	if cmd != nil {
		if err := cmd.Wait(); err != nil {
			return
		}
	}
}

// Inspect gathers exact row counts for every base table in the current schema and computes
// SHA-256 checksums for all rows in mail_attachments when that table exists.
func (t *PGTool) Inspect(ctx context.Context) (backupcap.DatabaseSnapshot, error) {
	snapshot := backupcap.DatabaseSnapshot{
		TableCounts:         make(map[string]int64),
		AttachmentChecksums: make(map[string]string),
	}
	if err := ctx.Err(); err != nil {
		return snapshot, err
	}
	if t == nil || t.db == nil {
		return snapshot, nil
	}

	var tables []string
	if err := t.db.WithContext(ctx).Raw(`
		SELECT table_name
		FROM information_schema.tables
		WHERE table_schema = current_schema()
		  AND table_type = 'BASE TABLE'
		ORDER BY table_name
	`).Scan(&tables).Error; err != nil {
		return snapshot, fmt.Errorf("backup: list tables for inspection: %w", err)
	}

	hasMailAttachments := false
	for _, tableName := range tables {
		var count int64
		query := fmt.Sprintf("SELECT COUNT(*) FROM %s", quotePGIdent(tableName))
		if err := t.db.WithContext(ctx).Raw(query).Scan(&count).Error; err != nil {
			return snapshot, fmt.Errorf("backup: count rows in table %q: %w", tableName, err)
		}
		snapshot.TableCounts[tableName] = count
		if tableName == "mail_attachments" {
			hasMailAttachments = true
		}
	}

	if hasMailAttachments {
		if err := t.inspectMailAttachments(ctx, &snapshot); err != nil {
			return snapshot, err
		}
	}

	return snapshot, nil
}

func (t *PGTool) inspectMailAttachments(ctx context.Context, snapshot *backupcap.DatabaseSnapshot) error {
	rows, err := t.db.WithContext(ctx).Raw(`
		SELECT id, content
		FROM mail_attachments
		ORDER BY id ASC
	`).Rows()
	if err != nil {
		return fmt.Errorf("backup: query mail_attachments for checksums: %w", err)
	}
	defer func() {
		_ = rows.Close()
	}()

	for rows.Next() {
		var (
			id      int64
			content []byte
		)
		if scanErr := rows.Scan(&id, &content); scanErr != nil {
			return fmt.Errorf("backup: scan mail_attachments row: %w", scanErr)
		}
		sum := sha256.Sum256(content)
		snapshot.AttachmentChecksums[fmt.Sprintf("mail_attachment:%d", id)] = hex.EncodeToString(sum[:])
		snapshot.AttachmentCount++
		snapshot.AttachmentBytes += int64(len(content))
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("backup: iterate mail_attachments rows: %w", err)
	}
	return nil
}

func (t *PGTool) validateConnConfig() error {
	if t == nil {
		return errors.New("backup: pg tool is not initialized")
	}
	if strings.TrimSpace(t.cfg.Host) == "" {
		return errors.New("backup: database host is required")
	}
	if t.cfg.Port < 1 || t.cfg.Port > 65_535 {
		return errors.New("backup: database port must be between 1 and 65535")
	}
	if strings.TrimSpace(t.cfg.Username) == "" {
		return errors.New("backup: database username is required")
	}
	if strings.TrimSpace(t.cfg.Name) == "" {
		return errors.New("backup: database name is required")
	}
	return nil
}

func (t *PGTool) pgEnv() []string {
	base := os.Environ()
	env := make([]string, 0, len(base)+2)
	for _, entry := range base {
		if strings.HasPrefix(entry, "PGPASSWORD=") || strings.HasPrefix(entry, "PGSSLMODE=") {
			continue
		}
		env = append(env, entry)
	}
	sslMode := strings.TrimSpace(t.cfg.SSLMode)
	if sslMode == "" {
		sslMode = "disable"
	}
	env = append(env, "PGPASSWORD="+t.cfg.Password, "PGSSLMODE="+sslMode)
	return env
}

func (t *PGTool) dumpBinary() string {
	if strings.TrimSpace(t.pgDumpBin) != "" {
		return t.pgDumpBin
	}
	return defaultPGDumpBin
}

func (t *PGTool) restoreBinary() string {
	if strings.TrimSpace(t.pgRestoreBin) != "" {
		return t.pgRestoreBin
	}
	return defaultPGRestoreBin
}

func (t *PGTool) formatExecError(err error, stderr *limitedBuffer) string {
	errMsg := t.sanitizeOutput(err.Error())
	if stderr == nil {
		return errMsg
	}
	detail := strings.TrimSpace(t.sanitizeOutput(stderr.String()))
	if detail == "" {
		return errMsg
	}
	return fmt.Sprintf("%s: %s", errMsg, detail)
}

func (t *PGTool) sanitizeOutput(raw string) string {
	if t != nil && t.cfg.Password != "" {
		raw = strings.ReplaceAll(raw, t.cfg.Password, "[REDACTED]")
	}
	return raw
}

func quotePGIdent(ident string) string {
	return `"` + strings.ReplaceAll(ident, `"`, `""`) + `"`
}

type limitedBuffer struct {
	buf       bytes.Buffer
	limit     int
	truncated bool
}

func newLimitedBuffer(limit int) *limitedBuffer {
	return &limitedBuffer{limit: limit}
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	total := len(p)
	remaining := b.limit - b.buf.Len()
	if remaining <= 0 {
		b.truncated = true
		return total, nil
	}
	if len(p) > remaining {
		_, _ = b.buf.Write(p[:remaining])
		b.truncated = true
		return total, nil
	}
	_, _ = b.buf.Write(p)
	return total, nil
}

func (b *limitedBuffer) String() string {
	if !b.truncated {
		return b.buf.String()
	}
	return b.buf.String() + " [truncated]"
}

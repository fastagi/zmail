package operatorcommands

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/bootstrap"
	backupcap "github.com/fastagi/zmail/api/internal/capabilities/backup"
	backupinfra "github.com/fastagi/zmail/api/internal/infra/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/console"
	"github.com/fastagi/zmail/api/internal/infra/database"
)

const (
	minBackupWorkerInterval = time.Second
	maxBackupWorkerInterval = 168 * time.Hour
)

var errBackupRestoreConflictingFlags = errors.New(
	"backup:restore flags --verify-only and --force are mutually exclusive",
)

type backupRunArgs struct {
	trigger        string
	attachmentsDir string
	jsonOutput     bool
}

type backupWorkArgs struct {
	interval       time.Duration
	intervalSet    bool
	once           bool
	attachmentsDir string
}

type backupListArgs struct {
	jsonOutput bool
}

type backupRestoreArgs struct {
	backupID       string
	force          bool
	verifyOnly     bool
	attachmentsDir string
	jsonOutput     bool
}

// BackupRunCommand creates one encrypted offsite backup immediately.
type BackupRunCommand struct {
	output *console.Output
	stdout io.Writer
}

func NewBackupRunCommand() *BackupRunCommand {
	return &BackupRunCommand{output: console.NewOutput(), stdout: os.Stdout}
}

func (c *BackupRunCommand) Name() string { return "backup:run" }
func (c *BackupRunCommand) Description() string {
	return "Create an encrypted offsite backup of PostgreSQL and local attachments"
}
func (c *BackupRunCommand) Usage() string {
	return "backup:run [--trigger=manual|scheduled] [--attachments-dir=<path>] [--json]"
}

func (c *BackupRunCommand) Run(args []string) error {
	parsed, err := parseBackupRunArgs(args)
	if err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if loggerErr := bootstrap.InitLogger(cfg); loggerErr != nil {
		return loggerErr
	}

	db, err := database.NewDB(cfg)
	if err != nil {
		return fmt.Errorf("initialize backup database connection: %w", err)
	}
	if db != nil {
		defer closeGormDB(db)
	}

	mgr, err := backupinfra.NewManagerFromConfig(cfg, db, parsed.attachmentsDir)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	run, err := mgr.Backup(ctx, backupcap.BackupOptions{
		Trigger:               parsed.trigger,
		AttachmentsDir:        parsed.attachmentsDir,
		RequireAttachmentsDir: strings.TrimSpace(parsed.attachmentsDir) != "",
	})
	if err != nil {
		return err
	}

	if parsed.jsonOutput {
		return writeIndentedJSON(c.outWriter(), run)
	}
	c.output.Success(
		"Backup %s completed (%d bytes encrypted, %d bytes DB, %d attachment(s), %d pruned, %dms)",
		run.BackupID,
		run.SizeBytes,
		run.DatabaseBytes,
		run.AttachmentCount,
		run.PrunedCount,
		run.DurationMS,
	)
	return nil
}

// BackupWorkCommand runs scheduled encrypted offsite backups on a recurring interval.
type BackupWorkCommand struct {
	output *console.Output
}

func NewBackupWorkCommand() *BackupWorkCommand {
	return &BackupWorkCommand{output: console.NewOutput()}
}

func (c *BackupWorkCommand) Name() string { return "backup:work" }
func (c *BackupWorkCommand) Description() string {
	return "Run scheduled encrypted offsite backups on a recurring interval"
}
func (c *BackupWorkCommand) Usage() string {
	return "backup:work [--interval=<duration>] [--once] [--attachments-dir=<path>]"
}

func (c *BackupWorkCommand) Run(args []string) error {
	parsed, err := parseBackupWorkArgs(args)
	if err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if loggerErr := bootstrap.InitLogger(cfg); loggerErr != nil {
		return loggerErr
	}

	db, err := database.NewDB(cfg)
	if err != nil {
		return fmt.Errorf("initialize backup worker database connection: %w", err)
	}
	if db != nil {
		defer closeGormDB(db)
	}

	mgr, err := backupinfra.NewManagerFromConfig(cfg, db, parsed.attachmentsDir)
	if err != nil {
		return err
	}

	interval := cfg.Backup.ScheduleInterval
	if parsed.intervalSet {
		interval = parsed.interval
	}
	if interval <= 0 {
		interval = config.DefaultBackupScheduleInterval
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	repo := backupinfra.NewRepository(db)
	slog.Info(
		"backup.worker_started",
		"interval", interval.String(),
		"once", parsed.once,
		"bucket", cfg.Backup.Bucket,
		"endpoint_host", cfg.Backup.EndpointHost(),
		"prefix", cfg.Backup.Prefix,
	)

	completed, err := runBackupWorker(
		ctx,
		mgr,
		repo,
		interval,
		parsed.once,
		parsed.attachmentsDir,
		func() time.Time { return time.Now().UTC() },
		waitForBackupWorker,
	)
	if err != nil && !errors.Is(err, context.Canceled) {
		return err
	}
	slog.Info("backup.worker_stopped", "completed_runs", completed)
	c.output.Success("Backup worker stopped after %d backup run(s)", completed)
	return nil
}

// BackupListCommand lists encrypted offsite backups available in object storage.
type BackupListCommand struct {
	output *console.Output
	stdout io.Writer
}

func NewBackupListCommand() *BackupListCommand {
	return &BackupListCommand{output: console.NewOutput(), stdout: os.Stdout}
}

func (c *BackupListCommand) Name() string { return "backup:list" }
func (c *BackupListCommand) Description() string {
	return "List encrypted offsite backups stored in object storage"
}
func (c *BackupListCommand) Usage() string {
	return "backup:list [--json]"
}

func (c *BackupListCommand) Run(args []string) error {
	parsed, err := parseBackupListArgs(args)
	if err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if loggerErr := bootstrap.InitLogger(cfg); loggerErr != nil {
		return loggerErr
	}

	mgr, err := backupinfra.NewRestoreManagerFromConfig(cfg, "")
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	backups, err := mgr.ListBackups(ctx)
	if err != nil {
		return err
	}
	if backups == nil {
		backups = []backupcap.Metadata{}
	}

	if parsed.jsonOutput {
		return writeIndentedJSON(c.outWriter(), backups)
	}
	if len(backups) == 0 {
		c.output.Info("No offsite backups found")
		return nil
	}

	rows := make([][]string, len(backups))
	for i, item := range backups {
		tier := item.Tier
		if tier == "" {
			tier = "-"
		}
		rows[i] = []string{
			item.BackupID,
			item.CreatedAt.UTC().Format(time.RFC3339),
			strconv.FormatInt(item.SizeBytes, 10),
			strconv.FormatInt(item.DatabaseBytes, 10),
			strconv.Itoa(item.AttachmentCount),
			tier,
		}
	}
	c.output.Table([]string{"BACKUP ID", "CREATED AT", "SIZE BYTES", "DB BYTES", "ATTACHMENTS", "TIER"}, rows)
	return nil
}

// BackupRestoreCommand verifies or restores an encrypted offsite backup.
type BackupRestoreCommand struct {
	output *console.Output
	stdout io.Writer
}

func NewBackupRestoreCommand() *BackupRestoreCommand {
	return &BackupRestoreCommand{output: console.NewOutput(), stdout: os.Stdout}
}

func (c *BackupRestoreCommand) Name() string { return "backup:restore" }
func (c *BackupRestoreCommand) Description() string {
	return "Verify or restore an encrypted offsite backup into PostgreSQL and local attachments"
}
func (c *BackupRestoreCommand) Usage() string {
	return "backup:restore [--backup-id=<id|latest>] [--force] [--verify-only] [--attachments-dir=<path>] [--json]"
}

func (c *BackupRestoreCommand) Run(args []string) error {
	parsed, err := parseBackupRestoreArgs(args)
	if err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if loggerErr := bootstrap.InitLogger(cfg); loggerErr != nil {
		return loggerErr
	}

	mgr, err := backupinfra.NewRestoreManagerFromConfig(cfg, parsed.attachmentsDir)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	result, err := mgr.Restore(ctx, backupcap.RestoreOptions{
		BackupID:       parsed.backupID,
		VerifyOnly:     parsed.verifyOnly,
		Force:          parsed.force,
		AttachmentsDir: parsed.attachmentsDir,
	})
	if err != nil {
		return err
	}

	if parsed.jsonOutput {
		return writeIndentedJSON(c.outWriter(), result)
	}
	if result.VerifiedOnly {
		c.output.Success(
			"Verified backup %s (db=%d bytes, file_attachments=%d, db_attachments=%d)",
			result.BackupID,
			result.Manifest.Database.SizeBytes,
			result.Manifest.Attachments.FileCount,
			result.Manifest.Attachments.DBAttachmentCount,
		)
		return nil
	}
	c.output.Success(
		"Restored backup %s (%d attachment file(s) restored)",
		result.BackupID,
		result.RestoredAttachments,
	)
	return nil
}

type backupRunner interface {
	Backup(ctx context.Context, opts backupcap.BackupOptions) (backupcap.RunRecord, error)
}

type backupHistoryReader interface {
	LatestSuccessfulRun(ctx context.Context) (*backupcap.RunRecord, error)
}

func runBackupWorker(
	ctx context.Context,
	runner backupRunner,
	history backupHistoryReader,
	interval time.Duration,
	once bool,
	attachmentsDir string,
	now func() time.Time,
	wait func(context.Context, time.Duration) error,
) (int, error) {
	if runner == nil {
		return 0, errors.New("backup: worker manager is not initialized")
	}
	if interval <= 0 {
		interval = config.DefaultBackupScheduleInterval
	}
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	if wait == nil {
		wait = waitForBackupWorker
	}

	if once {
		run, err := runner.Backup(ctx, backupcap.BackupOptions{
			Trigger:               backupcap.TriggerScheduled,
			AttachmentsDir:        attachmentsDir,
			RequireAttachmentsDir: strings.TrimSpace(attachmentsDir) != "",
		})
		if err != nil {
			slog.ErrorContext(ctx, "backup.worker_run_failed", "backup_id", run.BackupID, "error", workerErrorSummary(run, err))
			return 0, err
		}
		logBackupSuccess(ctx, run)
		return 1, nil
	}

	if history != nil {
		latest, err := history.LatestSuccessfulRun(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return 0, ctx.Err()
			}
			slog.WarnContext(ctx, "backup.worker_history_lookup_failed", "error", err.Error())
		} else if delay := backupWorkInitialDelay(latest, interval, now()); delay > 0 {
			slog.InfoContext(ctx, "backup.worker_sleeping", "next_run_in", delay.String())
			if waitErr := wait(ctx, delay); waitErr != nil {
				return 0, waitErr
			}
		}
	}

	completed := 0
	for {
		if err := ctx.Err(); err != nil {
			return completed, err
		}
		run, err := runner.Backup(ctx, backupcap.BackupOptions{
			Trigger:               backupcap.TriggerScheduled,
			AttachmentsDir:        attachmentsDir,
			RequireAttachmentsDir: strings.TrimSpace(attachmentsDir) != "",
		})
		if err != nil {
			if ctx.Err() != nil {
				return completed, ctx.Err()
			}
			slog.ErrorContext(ctx, "backup.worker_run_failed", "backup_id", run.BackupID, "error", workerErrorSummary(run, err))
		} else {
			completed++
			logBackupSuccess(ctx, run)
		}

		if err := wait(ctx, interval); err != nil {
			return completed, err
		}
	}
}

func backupWorkInitialDelay(latestSuccess *backupcap.RunRecord, interval time.Duration, now time.Time) time.Duration {
	if latestSuccess == nil || interval <= 0 {
		return 0
	}
	ref := latestSuccess.CompletedAt
	if ref.IsZero() {
		ref = latestSuccess.StartedAt
	}
	if ref.IsZero() {
		return 0
	}
	elapsed := now.UTC().Sub(ref.UTC())
	if elapsed < 0 {
		return interval
	}
	if elapsed >= interval {
		return 0
	}
	return interval - elapsed
}

func logBackupSuccess(ctx context.Context, run backupcap.RunRecord) {
	slog.InfoContext(
		ctx,
		"backup.worker_run_succeeded",
		"backup_id", run.BackupID,
		"trigger", run.Trigger,
		"size_bytes", run.SizeBytes,
		"database_bytes", run.DatabaseBytes,
		"attachments_bytes", run.AttachmentsBytes,
		"attachment_count", run.AttachmentCount,
		"pruned_count", run.PrunedCount,
		"duration_ms", run.DurationMS,
	)
}

func waitForBackupWorker(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func parseBackupRunArgs(args []string) (backupRunArgs, error) {
	parsed := backupRunArgs{trigger: backupcap.TriggerManual}
	seen := make(map[string]bool)

	for i := 0; i < len(args); i++ {
		arg := args[i]
		if !strings.HasPrefix(arg, "--") {
			return backupRunArgs{}, fmt.Errorf("unknown backup:run argument %q", arg)
		}
		name, value, hasValue := strings.Cut(strings.TrimPrefix(arg, "--"), "=")
		if seen[name] {
			return backupRunArgs{}, fmt.Errorf("duplicate backup:run flag --%s", name)
		}
		seen[name] = true

		switch name {
		case "json":
			if hasValue {
				return backupRunArgs{}, errors.New("backup:run flag --json does not accept a value")
			}
			parsed.jsonOutput = true
		case "trigger":
			val, nextIdx, err := consumeFlagValue("backup:run", name, value, hasValue, args, i)
			if err != nil {
				return backupRunArgs{}, err
			}
			i = nextIdx
			if val != backupcap.TriggerManual && val != backupcap.TriggerScheduled {
				return backupRunArgs{}, fmt.Errorf("backup:run --trigger must be %q or %q", backupcap.TriggerManual, backupcap.TriggerScheduled)
			}
			parsed.trigger = val
		case "attachments-dir":
			val, nextIdx, err := consumeFlagValue("backup:run", name, value, hasValue, args, i)
			if err != nil {
				return backupRunArgs{}, err
			}
			i = nextIdx
			parsed.attachmentsDir = val
		default:
			return backupRunArgs{}, fmt.Errorf("unknown backup:run flag --%s", name)
		}
	}
	return parsed, nil
}

func parseBackupWorkArgs(args []string) (backupWorkArgs, error) {
	var parsed backupWorkArgs
	seen := make(map[string]bool)

	for i := 0; i < len(args); i++ {
		arg := args[i]
		if !strings.HasPrefix(arg, "--") {
			return backupWorkArgs{}, fmt.Errorf("unknown backup:work argument %q", arg)
		}
		name, value, hasValue := strings.Cut(strings.TrimPrefix(arg, "--"), "=")
		if seen[name] {
			return backupWorkArgs{}, fmt.Errorf("duplicate backup:work flag --%s", name)
		}
		seen[name] = true

		switch name {
		case "once":
			if hasValue {
				return backupWorkArgs{}, errors.New("backup:work flag --once does not accept a value")
			}
			parsed.once = true
		case "interval":
			val, nextIdx, err := consumeFlagValue("backup:work", name, value, hasValue, args, i)
			if err != nil {
				return backupWorkArgs{}, err
			}
			i = nextIdx
			dur, err := time.ParseDuration(val)
			if err != nil {
				return backupWorkArgs{}, fmt.Errorf("invalid backup:work --interval %q: %w", val, err)
			}
			if dur < minBackupWorkerInterval || dur > maxBackupWorkerInterval {
				return backupWorkArgs{}, fmt.Errorf(
					"backup:work --interval must be between %s and %s",
					minBackupWorkerInterval,
					maxBackupWorkerInterval,
				)
			}
			parsed.interval = dur
			parsed.intervalSet = true
		case "attachments-dir":
			val, nextIdx, err := consumeFlagValue("backup:work", name, value, hasValue, args, i)
			if err != nil {
				return backupWorkArgs{}, err
			}
			i = nextIdx
			parsed.attachmentsDir = val
		default:
			return backupWorkArgs{}, fmt.Errorf("unknown backup:work flag --%s", name)
		}
	}
	return parsed, nil
}

func parseBackupListArgs(args []string) (backupListArgs, error) {
	var parsed backupListArgs
	seen := make(map[string]bool)

	for _, arg := range args {
		if !strings.HasPrefix(arg, "--") {
			return backupListArgs{}, fmt.Errorf("unknown backup:list argument %q", arg)
		}
		name, _, hasValue := strings.Cut(strings.TrimPrefix(arg, "--"), "=")
		if seen[name] {
			return backupListArgs{}, fmt.Errorf("duplicate backup:list flag --%s", name)
		}
		seen[name] = true

		switch name {
		case "json":
			if hasValue {
				return backupListArgs{}, errors.New("backup:list flag --json does not accept a value")
			}
			parsed.jsonOutput = true
		default:
			return backupListArgs{}, fmt.Errorf("unknown backup:list flag --%s", name)
		}
	}
	return parsed, nil
}

func parseBackupRestoreArgs(args []string) (backupRestoreArgs, error) {
	parsed := backupRestoreArgs{backupID: "latest"}
	seen := make(map[string]bool)

	for i := 0; i < len(args); i++ {
		arg := args[i]
		if !strings.HasPrefix(arg, "--") {
			return backupRestoreArgs{}, fmt.Errorf("unknown backup:restore argument %q", arg)
		}
		name, value, hasValue := strings.Cut(strings.TrimPrefix(arg, "--"), "=")
		if seen[name] {
			return backupRestoreArgs{}, fmt.Errorf("duplicate backup:restore flag --%s", name)
		}
		seen[name] = true

		switch name {
		case "force":
			if hasValue {
				return backupRestoreArgs{}, errors.New("backup:restore flag --force does not accept a value")
			}
			parsed.force = true
		case "verify-only":
			if hasValue {
				return backupRestoreArgs{}, errors.New("backup:restore flag --verify-only does not accept a value")
			}
			parsed.verifyOnly = true
		case "json":
			if hasValue {
				return backupRestoreArgs{}, errors.New("backup:restore flag --json does not accept a value")
			}
			parsed.jsonOutput = true
		case "backup-id":
			val, nextIdx, err := consumeFlagValue("backup:restore", name, value, hasValue, args, i)
			if err != nil {
				return backupRestoreArgs{}, err
			}
			i = nextIdx
			if strings.TrimSpace(val) == "" {
				return backupRestoreArgs{}, errors.New("backup:restore --backup-id must not be empty")
			}
			parsed.backupID = strings.TrimSpace(val)
		case "attachments-dir":
			val, nextIdx, err := consumeFlagValue("backup:restore", name, value, hasValue, args, i)
			if err != nil {
				return backupRestoreArgs{}, err
			}
			i = nextIdx
			parsed.attachmentsDir = val
		default:
			return backupRestoreArgs{}, fmt.Errorf("unknown backup:restore flag --%s", name)
		}
	}
	if parsed.verifyOnly && parsed.force {
		return backupRestoreArgs{}, errBackupRestoreConflictingFlags
	}
	return parsed, nil
}

func workerErrorSummary(run backupcap.RunRecord, err error) string {
	if summary := strings.TrimSpace(run.ErrorSummary); summary != "" {
		return summary
	}
	if err != nil {
		return err.Error()
	}
	return ""
}

func consumeFlagValue(
	command string,
	name string,
	value string,
	hasValue bool,
	args []string,
	index int,
) (string, int, error) {
	if hasValue {
		if strings.TrimSpace(value) == "" {
			return "", index, fmt.Errorf("%s flag --%s requires a value", command, name)
		}
		return value, index, nil
	}
	if index+1 >= len(args) || strings.HasPrefix(args[index+1], "--") {
		return "", index, fmt.Errorf("%s flag --%s requires a value", command, name)
	}
	return args[index+1], index + 1, nil
}

func (c *BackupRunCommand) outWriter() io.Writer {
	if c.stdout != nil {
		return c.stdout
	}
	return os.Stdout
}

func (c *BackupListCommand) outWriter() io.Writer {
	if c.stdout != nil {
		return c.stdout
	}
	return os.Stdout
}

func (c *BackupRestoreCommand) outWriter() io.Writer {
	if c.stdout != nil {
		return c.stdout
	}
	return os.Stdout
}

func writeIndentedJSON(w io.Writer, payload any) error {
	encoded, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal json output: %w", err)
	}
	_, err = fmt.Fprintln(w, string(encoded))
	return err
}

func closeGormDB(db *gorm.DB) {
	if db == nil {
		return
	}
	if sqlDB, err := db.DB(); err == nil {
		_ = sqlDB.Close()
	}
}

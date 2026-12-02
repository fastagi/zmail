package operator

import (
	"github.com/google/wire"

	"github.com/fastagi/zmail/api/internal/domain"
	infrabackup "github.com/fastagi/zmail/api/internal/infra/backup"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/starter/assembly"
)

// ProviderSet wires the optional platform-operator starter.
var ProviderSet = wire.NewSet(
	NewRepository,
	wire.Bind(new(grantStore), new(*repository)),
	ProvideBackupRunReader,
	NewService,
	wire.Bind(new(domain.OperatorGrantStore), new(*service)),
	wire.Struct(new(Surfaces), "*"),
	NewHandler,
)

// ProvideBackupRunReader adapts the infrastructure backup repository to the operator read seam.
func ProvideBackupRunReader(repo *infrabackup.Repository) BackupRunReader {
	if repo == nil {
		return nil
	}
	return repo
}

// NewStarterManifest describes operator dependencies, routes, and persistence ownership.
func NewStarterManifest(handler *Handler) assembly.StarterManifest {
	return assembly.NewStaticStarterManifest(
		config.StarterOperator,
		assembly.WithStarterSummary("Platform operators: CLI-managed grants and the Admin Console cookie session."),
		assembly.WithStarterDependencies(config.StarterUser, config.StarterAudit),
		assembly.WithStarterModule(handler),
		assembly.WithStarterMigrationNames(
			"2026_10_01_000000_create_platform_operators_table",
			"2026_11_29_090000_add_platform_operator_scope",
			"2026_12_01_090000_add_platform_operator_mail_content",
		),
	)
}

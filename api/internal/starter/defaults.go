package starter

import (
	"fmt"

	"github.com/google/wire"

	"github.com/fastagi/zmail/api/database/seeders"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/migration"
	"github.com/fastagi/zmail/api/internal/modules/agentgrant"
	"github.com/fastagi/zmail/api/internal/modules/apikey"
	"github.com/fastagi/zmail/api/internal/modules/asset"
	"github.com/fastagi/zmail/api/internal/modules/audit"
	"github.com/fastagi/zmail/api/internal/modules/broadcast"
	"github.com/fastagi/zmail/api/internal/modules/externalmail"
	"github.com/fastagi/zmail/api/internal/modules/mailbox"
	"github.com/fastagi/zmail/api/internal/modules/maildomain"
	"github.com/fastagi/zmail/api/internal/modules/notification"
	"github.com/fastagi/zmail/api/internal/modules/operator"
	"github.com/fastagi/zmail/api/internal/modules/organization"
	permissionstarter "github.com/fastagi/zmail/api/internal/modules/permission"
	"github.com/fastagi/zmail/api/internal/modules/roster"
	"github.com/fastagi/zmail/api/internal/modules/setting"
	"github.com/fastagi/zmail/api/internal/modules/transactional"
	"github.com/fastagi/zmail/api/internal/modules/triage"
	"github.com/fastagi/zmail/api/internal/modules/usage"
	"github.com/fastagi/zmail/api/internal/modules/user"
	"github.com/fastagi/zmail/api/internal/modules/webhook"
	"github.com/fastagi/zmail/api/internal/starter/assembly"
	// fastbuild:slot api.starter.imports
)

// ProviderSet wires every available starter provider and the configured registry.
var ProviderSet = wire.NewSet(
	audit.ProviderSet,
	apikey.ProviderSet,
	user.ProviderSet,
	organization.ProviderSet,
	permissionstarter.ProviderSet,
	notification.ProviderSet,
	asset.ProviderSet,
	setting.ProviderSet,
	usage.ProviderSet,
	webhook.ProviderSet,
	operator.ProviderSet,
	roster.ProviderSet,
	triage.ProviderSet,
	agentgrant.ProviderSet,
	transactional.ProviderSet,
	broadcast.ProviderSet,
	maildomain.ProviderSet,
	externalmail.ProviderSet,
	mailbox.ProviderSet,
	// fastbuild:slot api.starter.providers
	wire.Struct(new(Handlers), "*"),
	NewConfiguredRegistry,
)

// Handlers carries each starter's runtime HTTP module. Wire fills every field, so adding a starter
// adds one field here instead of a positional parameter to every assembly function. A nil
// *Handlers describes starters without runtime modules: catalog, validation, migration, and seeder
// resolution only need that static metadata.
type Handlers struct {
	Audit         *audit.Handler
	APIKey        *apikey.Handler
	User          *user.Handler
	Organization  *organization.Handler
	Permission    *permissionstarter.Handler
	Notification  *notification.Handler
	Asset         *asset.Handler
	Setting       *setting.Handler
	Usage         *usage.Handler
	Webhook       *webhook.Handler
	Operator      *operator.Handler
	Roster        *roster.Handler
	Triage        *triage.Handler
	AgentGrant    *agentgrant.Handler
	Transactional *transactional.Handler
	Broadcast     *broadcast.Handler
	MailDomain    *maildomain.Handler
	ExternalMail  *externalmail.Handler
	Mailbox       *mailbox.Handler
	// fastbuild:slot api.starter.handlers
}

func (h *Handlers) orMetadataOnly() *Handlers {
	if h == nil {
		return &Handlers{}
	}
	return h
}

// NewConfiguredRegistry assembles defaults plus configured optional starters and registers their
// migrations on the application migrator from the same selection snapshot.
func NewConfiguredRegistry(cfg *config.Config, migrator *migration.Migrator, handlers *Handlers) (*Registry, error) {
	manifests, err := ConfiguredManifests(cfg, handlers)
	if err != nil {
		return nil, err
	}
	registry, err := registryFromManifests(manifests)
	if err != nil {
		return nil, err
	}
	if migrator != nil {
		if err := registerCoreMigrations(registry); err != nil {
			return nil, err
		}
		migrator.RegisterMany(registry.Migrations())
	}
	return registry, nil
}

// NewDefaultRegistry creates the default scaffold starter registry.
func NewDefaultRegistry(handlers *Handlers) (*Registry, error) {
	return registryFromManifests(DefaultManifests(handlers))
}

// OptionalManifests returns the starters available for additive activation.
func OptionalManifests(handlers *Handlers) []assembly.StarterManifest {
	h := handlers.orMetadataOnly()
	return []assembly.StarterManifest{
		organization.NewStarterManifest(h.Organization),
		permissionstarter.NewStarterManifest(h.Permission),
		notification.NewStarterManifest(h.Notification),
		asset.NewStarterManifest(h.Asset),
		setting.NewStarterManifest(h.Setting),
		usage.NewStarterManifest(h.Usage),
		webhook.NewStarterManifest(h.Webhook),
		operator.NewStarterManifest(h.Operator),
		mailbox.NewStarterManifest(h.Mailbox, h.Roster, h.Triage, h.AgentGrant, h.Transactional, h.Broadcast, h.MailDomain, h.ExternalMail),
		// fastbuild:slot api.starter.manifests
	}
}

// ConfiguredManifests resolves one validated configuration snapshot into active manifests.
func ConfiguredManifests(cfg *config.Config, handlers *Handlers) ([]assembly.StarterManifest, error) {
	if cfg == nil {
		return nil, fmt.Errorf("config is required for starter selection")
	}
	catalog, err := NewCatalog(DefaultManifests(handlers), OptionalManifests(handlers))
	if err != nil {
		return nil, err
	}
	return catalog.Select(cfg.Starters.Optional)
}

// ValidateConfig fails before infrastructure work when starter selection is ambiguous.
func ValidateConfig(cfg *config.Config) error {
	_, err := ConfiguredManifests(cfg, nil)
	return err
}

// AvailableCatalog returns the complete starter catalog without requiring
// handlers, infrastructure, or a running application.
func AvailableCatalog() (*Catalog, error) {
	return NewCatalog(DefaultManifests(nil), OptionalManifests(nil))
}

// DefaultManifests returns the starter manifests enabled in the default scaffold.
func DefaultManifests(handlers *Handlers) []assembly.StarterManifest {
	h := handlers.orMetadataOnly()
	return []assembly.StarterManifest{
		audit.NewStarterManifest(h.Audit),
		apikey.NewStarterManifest(h.APIKey),
		user.NewStarterManifest(h.User),
	}
}

// DefaultMigrations returns the migrations enabled by the default starters.
func DefaultMigrations() (map[string]migration.Migration, error) {
	registry, err := registryFromManifests(DefaultManifests(nil))
	if err != nil {
		return nil, err
	}
	if err := registerCoreMigrations(registry); err != nil {
		return nil, err
	}
	return registry.Migrations(), nil
}

// ConfiguredMigrations returns migrations from the same additive starter selection as HTTP.
func ConfiguredMigrations(cfg *config.Config) (map[string]migration.Migration, error) {
	manifests, err := ConfiguredManifests(cfg, nil)
	if err != nil {
		return nil, err
	}
	registry, err := registryFromManifests(manifests)
	if err != nil {
		return nil, err
	}
	if err := registerCoreMigrations(registry); err != nil {
		return nil, err
	}
	return registry.Migrations(), nil
}

// coreMigrations are owned by the HTTP kernel and infrastructure rather than by any starter.
var coreMigrations = []string{
	"2026_07_31_000000_create_workflow_tasks_table",
	"2026_12_26_090000_create_backup_runs_table",
	"2026_10_11_000000_create_rate_limit_buckets_table",
}

func registerCoreMigrations(registry *Registry) error {
	for _, name := range coreMigrations {
		if err := registry.RegisterMigrationByName(name); err != nil {
			return err
		}
	}
	return nil
}

// DefaultSeeders returns the seeders enabled by the default starters.
func DefaultSeeders() ([]seeders.Seeder, error) {
	registry, err := registryFromManifests(DefaultManifests(nil))
	if err != nil {
		return nil, err
	}
	return registry.Seeders(), nil
}

// ConfiguredSeeders returns seeders from the same additive starter selection as HTTP.
func ConfiguredSeeders(cfg *config.Config) ([]seeders.Seeder, error) {
	manifests, err := ConfiguredManifests(cfg, nil)
	if err != nil {
		return nil, err
	}
	registry, err := registryFromManifests(manifests)
	if err != nil {
		return nil, err
	}
	return registry.Seeders(), nil
}

func registryFromManifests(manifests []assembly.StarterManifest) (*Registry, error) {
	registry := NewRegistry()
	for _, manifest := range manifests {
		if err := registry.ApplyManifest(manifest); err != nil {
			return nil, err
		}
	}
	return registry, nil
}

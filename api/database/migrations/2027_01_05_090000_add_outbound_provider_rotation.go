package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_05_090000_add_outbound_provider_rotation", &addOutboundProviderRotation{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addOutboundProviderRotation struct {
	migration.BaseMigration
}

func (m *addOutboundProviderRotation) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE organizations ADD COLUMN outbound_provider_next_ses boolean NOT NULL DEFAULT false`,
		`ALTER TABLE organizations DROP CONSTRAINT chk_organizations_outbound_provider_policy,
		 ADD CONSTRAINT chk_organizations_outbound_provider_policy
		 CHECK (outbound_provider_policy IN ('cloudflare', 'ses', 'cloudflare_then_ses', 'round_robin'))`,
	)
}

func (m *addOutboundProviderRotation) Down(db *gorm.DB) error {
	return execStatements(db,
		`UPDATE organizations SET outbound_provider_policy = 'cloudflare' WHERE outbound_provider_policy = 'round_robin'`,
		`ALTER TABLE organizations DROP COLUMN outbound_provider_next_ses,
		 DROP CONSTRAINT chk_organizations_outbound_provider_policy,
		 ADD CONSTRAINT chk_organizations_outbound_provider_policy
		 CHECK (outbound_provider_policy IN ('cloudflare', 'ses', 'cloudflare_then_ses'))`,
	)
}

package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_03_090000_add_organization_outbound_provider_policy", &addOrganizationOutboundProviderPolicy{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addOrganizationOutboundProviderPolicy struct {
	migration.BaseMigration
}

// Up adds the per-organization outbound mail provider policy column with default 'cloudflare'
// so existing organizations keep unchanged behavior until an operator opts them in.
func (m *addOrganizationOutboundProviderPolicy) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE organizations ADD COLUMN outbound_provider_policy varchar(32) NOT NULL DEFAULT 'cloudflare'`,
		`ALTER TABLE organizations ADD CONSTRAINT chk_organizations_outbound_provider_policy
		  CHECK (outbound_provider_policy IN ('cloudflare', 'ses', 'cloudflare_then_ses'))`,
	)
}

// Down drops the per-organization outbound mail provider policy column and constraint.
func (m *addOrganizationOutboundProviderPolicy) Down(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE organizations DROP CONSTRAINT IF EXISTS chk_organizations_outbound_provider_policy`,
		`ALTER TABLE organizations DROP COLUMN IF EXISTS outbound_provider_policy`,
	)
}

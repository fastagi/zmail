package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_03_090000_add_mail_domain_own_dns", &addMailDomainOwnDNS{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addMailDomainOwnDNS struct {
	migration.BaseMigration
}

// Up adds own-DNS (external_dns_ses) columns to mail_domains, backfills dns_mode from existing
// Cloudflare relationships, and replaces the global unique name index with a verified-only unique
// index plus a per-organization unique index so pending claims cannot squat domains across orgs.
func (m *addMailDomainOwnDNS) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_domains ADD COLUMN dns_mode varchar(32) NOT NULL DEFAULT 'cloudflare_operator'`,
		`ALTER TABLE mail_domains ADD CONSTRAINT chk_mail_domains_dns_mode CHECK (dns_mode IN ('cloudflare_operator','cloudflare_managed','cloudflare_byo','external_dns_ses'))`,
		`ALTER TABLE mail_domains ADD COLUMN inbound_transition varchar(16) NOT NULL DEFAULT 'none'`,
		`ALTER TABLE mail_domains ADD CONSTRAINT chk_mail_domains_inbound_transition CHECK (inbound_transition IN ('none','dual'))`,
		`ALTER TABLE mail_domains ADD COLUMN verification_token varchar(64) NOT NULL DEFAULT ''`,
		`ALTER TABLE mail_domains ADD COLUMN ses_dkim_tokens jsonb NOT NULL DEFAULT '[]'`,
		`ALTER TABLE mail_domains ADD COLUMN ses_region varchar(32) NOT NULL DEFAULT ''`,
		`UPDATE mail_domains SET dns_mode = 'cloudflare_byo' WHERE cloudflare_connection_id IS NOT NULL`,
		`UPDATE mail_domains SET dns_mode = 'cloudflare_managed' WHERE cloudflare_connection_id IS NULL AND mail_zone_id IS NOT NULL`,
		`DROP INDEX IF EXISTS idx_mail_domains_name`,
		`CREATE UNIQUE INDEX idx_mail_domains_verified_name ON mail_domains (name) WHERE status = 'verified'`,
		`CREATE UNIQUE INDEX idx_mail_domains_org_name ON mail_domains (organization_id, name)`,
	)
}

// Down removes external_dns_ses rows and deduplicates any remaining names before restoring the
// global unique name index and dropping the own-DNS columns.
func (m *addMailDomainOwnDNS) Down(db *gorm.DB) error {
	return execStatements(db,
		`DELETE FROM mail_domains WHERE dns_mode = 'external_dns_ses'`,
		`DELETE FROM mail_domains a USING mail_domains b
			WHERE a.name = b.name AND a.id <> b.id
			AND ((b.status = 'verified' AND a.status <> 'verified') OR (b.status = a.status AND a.id > b.id))`,
		`DROP INDEX IF EXISTS idx_mail_domains_org_name`,
		`DROP INDEX IF EXISTS idx_mail_domains_verified_name`,
		`CREATE UNIQUE INDEX idx_mail_domains_name ON mail_domains (name)`,
		`ALTER TABLE mail_domains DROP CONSTRAINT IF EXISTS chk_mail_domains_inbound_transition`,
		`ALTER TABLE mail_domains DROP CONSTRAINT IF EXISTS chk_mail_domains_dns_mode`,
		`ALTER TABLE mail_domains DROP COLUMN IF EXISTS ses_region`,
		`ALTER TABLE mail_domains DROP COLUMN IF EXISTS ses_dkim_tokens`,
		`ALTER TABLE mail_domains DROP COLUMN IF EXISTS verification_token`,
		`ALTER TABLE mail_domains DROP COLUMN IF EXISTS inbound_transition`,
		`ALTER TABLE mail_domains DROP COLUMN IF EXISTS dns_mode`,
	)
}

package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_08_090000_add_mail_ses_connections", &addMailSESConnections{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addMailSESConnections struct {
	migration.BaseMigration
}

// Up stores at most one organization-owned Amazon SES connection per organization, with its
// credentials encrypted by the application, and lets a mail domain name the connection that
// sends its outbound mail. The domain reference has no cascade, so a connection that still sends
// for a domain cannot be deleted.
func (*addMailSESConnections) Up(db *gorm.DB) error {
	return execStatements(db,
		`CREATE TABLE mail_ses_connections (
			id uuid PRIMARY KEY,
			organization_id bigint NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			region varchar(32) NOT NULL,
			access_key_cipher text NOT NULL,
			access_key_last4 varchar(4) NOT NULL,
			secret_cipher text NOT NULL,
			configuration_set varchar(64) NOT NULL DEFAULT '',
			sending_enabled boolean NOT NULL DEFAULT false,
			production_access boolean NOT NULL DEFAULT false,
			enforcement_status varchar(32) NOT NULL DEFAULT '',
			max_24_hour_send double precision NOT NULL DEFAULT 0,
			max_send_rate double precision NOT NULL DEFAULT 0,
			verified_at timestamptz NOT NULL,
			created_by bigint NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE UNIQUE INDEX idx_mail_ses_connections_organization ON mail_ses_connections (organization_id)`,
		`ALTER TABLE mail_domains ADD COLUMN ses_connection_id uuid REFERENCES mail_ses_connections(id)`,
		`CREATE INDEX idx_mail_domains_ses_connection ON mail_domains (ses_connection_id) WHERE ses_connection_id IS NOT NULL`,
	)
}

// Down returns every bound domain to the instance providers and discards stored credentials.
func (*addMailSESConnections) Down(db *gorm.DB) error {
	return execStatements(db,
		`DROP INDEX IF EXISTS idx_mail_domains_ses_connection`,
		`ALTER TABLE mail_domains DROP COLUMN IF EXISTS ses_connection_id`,
		`DROP TABLE IF EXISTS mail_ses_connections`,
	)
}

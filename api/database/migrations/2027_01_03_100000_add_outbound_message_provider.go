package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_03_100000_add_outbound_message_provider", &addOutboundMessageProvider{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addOutboundMessageProvider struct {
	migration.BaseMigration
}

// Up records which outbound provider sent each mailbox or transactional message.
func (m *addOutboundMessageProvider) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_messages ADD COLUMN outbound_provider varchar(32) NOT NULL DEFAULT ''`,
		`ALTER TABLE transactional_messages ADD COLUMN outbound_provider varchar(32) NOT NULL DEFAULT ''`,
	)
}

// Down drops the outbound_provider columns from mail_messages and transactional_messages.
func (m *addOutboundMessageProvider) Down(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE transactional_messages DROP COLUMN IF EXISTS outbound_provider`,
		`ALTER TABLE mail_messages DROP COLUMN IF EXISTS outbound_provider`,
	)
}

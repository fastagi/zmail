package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_04_100000_add_mail_recipient_count", &addMailRecipientCount{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addMailRecipientCount struct {
	migration.BaseMigration
}

// Up adds recipient_count to mail_messages and mail_deleted_sends so outbound daily quotas count
// unique recipients rather than message rows, and backfills existing outbound messages.
func (m *addMailRecipientCount) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_messages ADD COLUMN recipient_count integer NOT NULL DEFAULT 1 CHECK (recipient_count >= 1)`,
		`UPDATE mail_messages
			SET recipient_count = GREATEST(
				1,
				COALESCE(jsonb_array_length(to_addresses::jsonb), 0)
				+ COALESCE(jsonb_array_length(cc_addresses::jsonb), 0)
				+ COALESCE(jsonb_array_length(bcc_addresses::jsonb), 0)
			)
			WHERE direction = 'outbound'`,
		`ALTER TABLE mail_deleted_sends ADD COLUMN recipient_count integer NOT NULL DEFAULT 1 CHECK (recipient_count >= 1)`,
	)
}

// Down drops recipient_count from mail_deleted_sends and mail_messages.
func (m *addMailRecipientCount) Down(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_deleted_sends DROP COLUMN IF EXISTS recipient_count`,
		`ALTER TABLE mail_messages DROP COLUMN IF EXISTS recipient_count`,
	)
}

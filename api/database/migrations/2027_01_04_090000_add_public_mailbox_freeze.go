package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_04_090000_add_public_mailbox_freeze", &addPublicMailboxFreeze{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addPublicMailboxFreeze struct {
	migration.BaseMigration
}

// Up creates mailbox_outbound_freezes to persist operator freeze/unfreeze state across restarts,
// API replicas, and background mail workers.
func (m *addPublicMailboxFreeze) Up(db *gorm.DB) error {
	return execStatements(db,
		`CREATE TABLE mailbox_outbound_freezes (
			mailbox_id bigint PRIMARY KEY REFERENCES mailboxes(id) ON DELETE CASCADE,
			state varchar(16) NOT NULL CHECK (state IN ('frozen', 'unfrozen')),
			reason varchar(255) NOT NULL DEFAULT '',
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE INDEX idx_mailbox_outbound_freezes_state ON mailbox_outbound_freezes (state)`,
	)
}

// Down drops mailbox_outbound_freezes.
func (m *addPublicMailboxFreeze) Down(db *gorm.DB) error {
	return execStatements(db,
		`DROP TABLE IF EXISTS mailbox_outbound_freezes`,
	)
}

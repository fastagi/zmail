package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_14_090000_add_mail_in_flight_index", &addMailInFlightIndex{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addMailInFlightIndex struct {
	migration.BaseMigration
}

// Up adds the index the mail worker reads on every tick to find sends whose process stopped during
// the provider call. It holds only messages whose attempt started and has no outcome yet, so it
// stays nearly empty however much mail is stored.
//
// It covers columns that already exist, so a large installation can build it beforehand with
// CREATE INDEX CONCURRENTLY (see UPGRADING.md); IF NOT EXISTS then skips it here.
func (m *addMailInFlightIndex) Up(db *gorm.DB) error {
	return execStatements(db,
		`CREATE INDEX IF NOT EXISTS idx_mail_messages_in_flight
		  ON mail_messages (send_lane, send_attempted_at)
		  WHERE direction = 'outbound' AND status = 'queued' AND queued_reason IS NULL`,
	)
}

// Down drops the in-flight index.
func (m *addMailInFlightIndex) Down(db *gorm.DB) error {
	return execStatements(db, `DROP INDEX IF EXISTS idx_mail_messages_in_flight`)
}

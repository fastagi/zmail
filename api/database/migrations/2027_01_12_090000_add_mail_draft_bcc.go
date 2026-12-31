package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_12_090000_add_mail_draft_bcc", &addMailDraftBcc{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addMailDraftBcc struct {
	migration.BaseMigration
}

// Up lets a draft keep its blind copies. The constant default rewrites no row, and an older API
// that does not name the column keeps saving drafts.
func (*addMailDraftBcc) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_drafts ADD COLUMN bcc_recipients text NOT NULL DEFAULT ''
		  CONSTRAINT mail_drafts_bcc_recipients_check CHECK (char_length(bcc_recipients) <= 4000)`,
	)
}

// Down forgets the blind copies of saved drafts.
func (*addMailDraftBcc) Down(db *gorm.DB) error {
	return execStatements(db, `ALTER TABLE mail_drafts DROP COLUMN IF EXISTS bcc_recipients`)
}

package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2026_12_31_100000_raise_mail_size_limits", &raiseMailSizeLimits{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type raiseMailSizeLimits struct {
	migration.BaseMigration
}

// Up lets a stored message source reach 40 MiB (it was 5 MiB), the size that carries 25 MiB of
// attachments after base64. File and source bytes are stored without a compression attempt
// (EXTERNAL): most files are already compressed, and trying costs CPU on every write. Existing
// rows are not rewritten; validating the new CHECK reads stored lengths, not the bytes.
func (m *raiseMailSizeLimits) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_message_sources DROP CONSTRAINT IF EXISTS chk_mail_message_sources_size`,
		`ALTER TABLE mail_message_sources ADD CONSTRAINT chk_mail_message_sources_size
		    CHECK (size = octet_length(raw) AND size BETWEEN 1 AND 41943040)`,
		`ALTER TABLE mail_message_sources ALTER COLUMN raw SET STORAGE EXTERNAL`,
		`ALTER TABLE mail_attachments ALTER COLUMN content SET STORAGE EXTERNAL`,
	)
}

// Down restores the 5 MiB bound without validating it, so a rollback succeeds while larger
// sources exist: they stay readable and new ones are refused.
func (m *raiseMailSizeLimits) Down(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_attachments ALTER COLUMN content SET STORAGE EXTENDED`,
		`ALTER TABLE mail_message_sources ALTER COLUMN raw SET STORAGE EXTENDED`,
		`ALTER TABLE mail_message_sources DROP CONSTRAINT IF EXISTS chk_mail_message_sources_size`,
		`ALTER TABLE mail_message_sources ADD CONSTRAINT chk_mail_message_sources_size
		    CHECK (size = octet_length(raw) AND size BETWEEN 1 AND 5242880) NOT VALID`,
	)
}

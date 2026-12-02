package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_03_090000_encrypt_mail_bot_whatsapp_webhook", &encryptMailBotWhatsAppWebhook{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type encryptMailBotWhatsAppWebhook struct {
	migration.BaseMigration
}

// Up replaces the plaintext whatsapp_webhook_url column with encrypted storage and a masked display column.
func (m *encryptMailBotWhatsAppWebhook) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_bot_settings ADD COLUMN IF NOT EXISTS encrypted_whatsapp_webhook TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE mail_bot_settings ADD COLUMN IF NOT EXISTS whatsapp_webhook_masked VARCHAR(255) NOT NULL DEFAULT ''`,
		`ALTER TABLE mail_bot_settings DROP COLUMN IF EXISTS whatsapp_webhook_url`,
	)
}

// Down restores the legacy whatsapp_webhook_url column and drops the encrypted/masked WhatsApp columns.
func (m *encryptMailBotWhatsAppWebhook) Down(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE mail_bot_settings ADD COLUMN IF NOT EXISTS whatsapp_webhook_url VARCHAR(1024) NOT NULL DEFAULT ''`,
		`ALTER TABLE mail_bot_settings DROP COLUMN IF EXISTS whatsapp_webhook_masked`,
		`ALTER TABLE mail_bot_settings DROP COLUMN IF EXISTS encrypted_whatsapp_webhook`,
	)
}

package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_02_090000_add_mail_bot_settings", &addMailBotSettings{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addMailBotSettings struct {
	migration.BaseMigration
}

// Up creates mail_bot_settings for per-member Feishu / WhatsApp bot push, DND, and daily briefing preferences.
func (m *addMailBotSettings) Up(db *gorm.DB) error {
	return execStatements(db,
		`CREATE TABLE IF NOT EXISTS mail_bot_settings (
			id BIGSERIAL PRIMARY KEY,
			organization_id BIGINT NOT NULL,
			user_id BIGINT NOT NULL,
			enabled BOOLEAN NOT NULL DEFAULT false,
			encrypted_feishu_webhook TEXT NOT NULL DEFAULT '',
			feishu_webhook_masked VARCHAR(255) NOT NULL DEFAULT '',
			encrypted_feishu_secret TEXT NOT NULL DEFAULT '',
			whatsapp_webhook_url VARCHAR(1024) NOT NULL DEFAULT '',
			filter_mode VARCHAR(32) NOT NULL DEFAULT 'important_only',
			dnd_enabled BOOLEAN NOT NULL DEFAULT true,
			dnd_start VARCHAR(5) NOT NULL DEFAULT '23:00',
			dnd_end VARCHAR(5) NOT NULL DEFAULT '08:00',
			timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
			morning_brief_time VARCHAR(5) NOT NULL DEFAULT '09:30',
			evening_brief_time VARCHAR(5) NOT NULL DEFAULT '18:00',
			last_brief_sent_at TIMESTAMPTZ NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_bot_settings_org_user
		  ON mail_bot_settings (organization_id, user_id)`,
	)
}

// Down drops mail_bot_settings and its unique organization-user index.
func (m *addMailBotSettings) Down(db *gorm.DB) error {
	return execStatements(db,
		`DROP INDEX IF EXISTS idx_mail_bot_settings_org_user`,
		`DROP TABLE IF EXISTS mail_bot_settings`,
	)
}

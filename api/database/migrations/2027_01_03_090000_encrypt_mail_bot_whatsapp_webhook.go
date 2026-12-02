package migrations

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"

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

// Up migrates existing plaintext whatsapp_webhook_url rows into encrypted_whatsapp_webhook and
// whatsapp_webhook_masked before dropping the plaintext column.
func (m *encryptMailBotWhatsAppWebhook) Up(db *gorm.DB) error {
	if err := execStatements(db,
		`ALTER TABLE mail_bot_settings ADD COLUMN IF NOT EXISTS encrypted_whatsapp_webhook TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE mail_bot_settings ADD COLUMN IF NOT EXISTS whatsapp_webhook_masked VARCHAR(255) NOT NULL DEFAULT ''`,
	); err != nil {
		return err
	}

	var hasPlaintextColumn int64
	if err := db.Raw(
		`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'mail_bot_settings' AND column_name = 'whatsapp_webhook_url'`,
	).Scan(&hasPlaintextColumn).Error; err != nil {
		return err
	}
	if hasPlaintextColumn > 0 {
		var rows []struct {
			ID  uint   `gorm:"column:id"`
			URL string `gorm:"column:whatsapp_webhook_url"`
		}
		if err := db.Raw(
			`SELECT id, whatsapp_webhook_url FROM mail_bot_settings WHERE TRIM(whatsapp_webhook_url) <> ''`,
		).Scan(&rows).Error; err != nil {
			return err
		}
		if len(rows) > 0 {
			key := strings.TrimSpace(os.Getenv("MAILBOX_SECRET_ENCRYPTION_KEY"))
			if key == "" {
				return errors.New("MAILBOX_SECRET_ENCRYPTION_KEY is required to encrypt existing mail_bot_settings.whatsapp_webhook_url rows")
			}
			for _, row := range rows {
				raw := strings.TrimSpace(row.URL)
				sealed, err := sealBotWebhookForMigration(key, raw)
				if err != nil {
					return fmt.Errorf("encrypt mail_bot_settings id=%d whatsapp_webhook_url: %w", row.ID, err)
				}
				masked := maskBotWebhookURLForMigration(raw)
				if err := db.Exec(
					`UPDATE mail_bot_settings SET encrypted_whatsapp_webhook = ?, whatsapp_webhook_masked = ? WHERE id = ?`,
					sealed, masked, row.ID,
				).Error; err != nil {
					return err
				}
			}
		}
	}

	return execStatements(db,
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

// sealBotWebhookForMigration mirrors mailbox.sealBotSecret ("enc:v1:" + base64(nonce || AES-256-GCM(SHA256(key), plaintext)))
// using only standard library crypto so migrations remain self-contained and never import live capability packages.
func sealBotWebhookForMigration(key, plaintext string) (string, error) {
	derived := sha256.Sum256([]byte(key))
	block, err := aes.NewCipher(derived[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	ciphertext := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return "enc:v1:" + base64.StdEncoding.EncodeToString(ciphertext), nil
}

func maskBotWebhookURLForMigration(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Host == "" {
		return "****"
	}
	path := strings.Trim(parsed.Path, "/")
	tail := ""
	if len(path) >= 4 {
		tail = path[len(path)-4:]
	}
	masked := fmt.Sprintf("%s://%s/.../****%s", strings.ToLower(parsed.Scheme), strings.ToLower(parsed.Host), tail)
	if len(masked) > 255 {
		masked = masked[:255]
	}
	return masked
}

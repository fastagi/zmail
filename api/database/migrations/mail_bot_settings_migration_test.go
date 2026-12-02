package migrations

import (
	"encoding/base64"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	capcrypto "github.com/fastagi/zmail/api/internal/capabilities/crypto"
	testplatform "github.com/fastagi/zmail/api/internal/infra/testing"
)

func TestEncryptMailBotWhatsAppWebhookUpDown(t *testing.T) {
	db := testplatform.OpenPostgres(t, nil)
	migrateAll(t, db)
	migratedSchema := dumpSchema(t, db)

	// Roll back just this migration to reproduce an existing pre-upgrade deployment.
	require.NoError(t, (&encryptMailBotWhatsAppWebhook{}).Down(db))

	const (
		encKey       = "0123456789abcdef0123456789abcdef"
		secretPath   = "secret-token-7788"
		secretQuery  = "supersecret999"
		plaintextURL = "https://hooks.example.com/whatsapp/" + secretPath + "?api_key=" + secretQuery
	)

	require.NoError(t, db.Exec(
		`INSERT INTO mail_bot_settings (organization_id, user_id, enabled, whatsapp_webhook_url, created_at, updated_at)
		 VALUES (10, 1, true, ?, now(), now()), (10, 2, false, '', now(), now())`,
		plaintextURL,
	).Error)

	// 1. Fail closed when plaintext WhatsApp rows exist and MAILBOX_SECRET_ENCRYPTION_KEY is unset.
	t.Setenv("MAILBOX_SECRET_ENCRYPTION_KEY", "")
	err := db.Transaction(func(tx *gorm.DB) error {
		return (&encryptMailBotWhatsAppWebhook{}).Up(tx)
	})
	require.Error(t, err, "Up must fail closed instead of wiping existing plaintext WhatsApp webhooks when MAILBOX_SECRET_ENCRYPTION_KEY is unset")

	var preserved string
	require.NoError(t, db.Raw(`SELECT whatsapp_webhook_url FROM mail_bot_settings WHERE organization_id = 10 AND user_id = 1`).Scan(&preserved).Error)
	assert.Equal(t, plaintextURL, preserved, "failed migration must preserve existing plaintext row")

	// 2. With MAILBOX_SECRET_ENCRYPTION_KEY configured, Up encrypts and masks existing rows before dropping whatsapp_webhook_url.
	t.Setenv("MAILBOX_SECRET_ENCRYPTION_KEY", encKey)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return (&encryptMailBotWhatsAppWebhook{}).Up(tx)
	}))
	assert.Equal(t, migratedSchema, dumpSchema(t, db), "Up must match the golden schema")

	var encryptedRow struct {
		Encrypted string `gorm:"column:encrypted_whatsapp_webhook"`
		Masked    string `gorm:"column:whatsapp_webhook_masked"`
	}
	require.NoError(t, db.Raw(
		`SELECT encrypted_whatsapp_webhook, whatsapp_webhook_masked FROM mail_bot_settings WHERE organization_id = 10 AND user_id = 1`,
	).Scan(&encryptedRow).Error)
	require.True(t, strings.HasPrefix(encryptedRow.Encrypted, "enc:v1:"), "expected enc:v1: prefix, got %q", encryptedRow.Encrypted)
	assert.NotContains(t, encryptedRow.Encrypted, secretPath)
	assert.NotContains(t, encryptedRow.Encrypted, secretQuery)
	assert.Equal(t, "https://hooks.example.com/.../****7788", encryptedRow.Masked)

	rawCipher, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(encryptedRow.Encrypted, "enc:v1:"))
	require.NoError(t, err)
	plain, err := capcrypto.NewAESEncryptorFromString(encKey).Decrypt(rawCipher)
	require.NoError(t, err)
	assert.Equal(t, plaintextURL, string(plain), "encrypted value must decrypt cleanly with MAILBOX_SECRET_ENCRYPTION_KEY")

	var emptyRow struct {
		Encrypted string `gorm:"column:encrypted_whatsapp_webhook"`
		Masked    string `gorm:"column:whatsapp_webhook_masked"`
	}
	require.NoError(t, db.Raw(
		`SELECT encrypted_whatsapp_webhook, whatsapp_webhook_masked FROM mail_bot_settings WHERE organization_id = 10 AND user_id = 2`,
	).Scan(&emptyRow).Error)
	assert.Empty(t, emptyRow.Encrypted)
	assert.Empty(t, emptyRow.Masked)

	// 3. When no non-empty plaintext WhatsApp rows exist, Up succeeds even without MAILBOX_SECRET_ENCRYPTION_KEY.
	require.NoError(t, db.Exec(`DELETE FROM mail_bot_settings`).Error)
	require.NoError(t, (&encryptMailBotWhatsAppWebhook{}).Down(db))
	t.Setenv("MAILBOX_SECRET_ENCRYPTION_KEY", "")
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return (&encryptMailBotWhatsAppWebhook{}).Up(tx)
	}))
	assert.Equal(t, migratedSchema, dumpSchema(t, db))
}

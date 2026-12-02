package mailbox

import (
	"net/http"
	"testing"

	"github.com/fastagi/zmail/api/internal/domain"
)

func TestBotSettingsRejectsMissingEncryptionKeyInNonProduction(t *testing.T) {
	svc, repo, call := newCopilotTestHarness(t, nil)
	svc.settings.Production = false
	svc.encryptor = nil

	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	// Saving a Feishu webhook without MAILBOX_SECRET_ENCRYPTION_KEY must fail closed even in staging/dev.
	rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"enabled":            true,
		"feishu_webhook_url": "https://open.feishu.cn/open-apis/bot/v2/hook/secret-token-1234",
	})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("PUT feishu_webhook_url without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
	if _, exists := repo.botRows[[2]uint{10, 1}]; exists {
		t.Fatalf("bot settings row must not be saved when encryptor is missing")
	}

	// Saving a Feishu signing secret without MAILBOX_SECRET_ENCRYPTION_KEY must also fail closed.
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"feishu_secret": "signing-secret-1234",
	})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("PUT feishu_secret without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
	if _, exists := repo.botRows[[2]uint{10, 1}]; exists {
		t.Fatalf("bot settings row must not be saved when encryptor is missing")
	}

	// Opening an existing encrypted webhook without encryptor must fail closed.
	repo.botRows[[2]uint{10, 1}] = domain.MailBotSettings{
		OrganizationID:         10,
		UserID:                 1,
		Enabled:                true,
		EncryptedFeishuWebhook: "dev:v1:dGVzdA==",
		FeishuWebhookMasked:    "https://open.feishu.cn/.../****1234",
		Saved:                  true,
	}
	rec = call(owner, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("POST test with dev:v1: ciphertext without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}

	// Even when a real encryptor is configured, legacy hardcoded-key dev:v1: ciphertexts must be rejected.
	svcWithKey, repoWithKey, callWithKey := newCopilotTestHarness(t, nil)
	svcWithKey.settings.Production = false
	repoWithKey.botRows[[2]uint{10, 1}] = domain.MailBotSettings{
		OrganizationID:         10,
		UserID:                 1,
		Enabled:                true,
		EncryptedFeishuWebhook: "dev:v1:dGVzdA==",
		FeishuWebhookMasked:    "https://open.feishu.cn/.../****1234",
		Saved:                  true,
	}
	rec = callWithKey(owner, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("POST test with dev:v1: ciphertext and real encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
}

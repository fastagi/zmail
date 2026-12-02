package wiring

import (
	"testing"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

func setSharedScopedWiringEnv(t *testing.T) {
	t.Helper()
	t.Setenv("APP_ENV", "production")
	t.Setenv("APP_URL", "https://app.example.com")
	t.Setenv("DB_ENABLED", "false")
	t.Setenv("QUEUE_DRIVER", "sync")
	t.Setenv("OPTIONAL_STARTERS", "organization,notification,webhook,operator,asset")
	t.Setenv("MAIL_PROVIDER", "resend")
	t.Setenv("MAIL_FROM", "noreply@example.com")
	t.Setenv("OBJECT_STORAGE_DRIVER", "r2")
	t.Setenv("AI_ENABLED", "true")
	t.Setenv("AI_DEFAULT_PROVIDER", "openai")
	t.Setenv("GOOGLE_OAUTH_CLIENT_ID", "shared-client-id.apps.googleusercontent.com")
	t.Setenv("OPERATOR_ALLOWED_ORIGINS", "https://admin.example.com")
	t.Setenv("RESEND_API_KEY", "")
	t.Setenv("WEBHOOK_ENCRYPTION_KEY", "")
	t.Setenv("R2_ACCESS_KEY_ID", "")
	t.Setenv("R2_SECRET_ACCESS_KEY", "")
	t.Setenv("R2_BUCKET", "")
	t.Setenv("R2_ENDPOINT", "")
	t.Setenv("R2_REGION", "")
	t.Setenv("OPENAI_API_KEY", "")
	t.Setenv("GOOGLE_OAUTH_CLIENT_SECRET", "")
	t.Setenv("AUTH_TOTP_ENCRYPTION_KEY", "")
}

func TestInitApplicationWithScopedComponentRuntimes(t *testing.T) {
	t.Run("notification worker wires without webhook, R2, AI, or OAuth secrets", func(t *testing.T) {
		setSharedScopedWiringEnv(t)
		t.Setenv("RESEND_API_KEY", "re_live_notification_worker_key")

		cfg, err := config.LoadRuntime(config.RuntimeScopeNotification)
		if err != nil {
			t.Fatalf("LoadRuntime(notification): %v", err)
		}
		application, err := InitApplicationWithConfig(cfg)
		if err != nil {
			t.Fatalf("InitApplicationWithConfig(notification): %v", err)
		}
		if application.NotificationDispatcher == nil {
			t.Fatal("expected NotificationDispatcher to be wired")
		}
	})

	t.Run("webhook worker wires without mail, R2, AI, or OAuth secrets", func(t *testing.T) {
		setSharedScopedWiringEnv(t)
		t.Setenv("WEBHOOK_ENCRYPTION_KEY", "0123456789abcdef0123456789abcdef")

		cfg, err := config.LoadRuntime(config.RuntimeScopeWebhook)
		if err != nil {
			t.Fatalf("LoadRuntime(webhook): %v", err)
		}
		application, err := InitApplicationWithConfig(cfg)
		if err != nil {
			t.Fatalf("InitApplicationWithConfig(webhook): %v", err)
		}
		if application.WebhookDispatcher == nil || application.WebhookMaintainer == nil {
			t.Fatal("expected WebhookDispatcher and WebhookMaintainer to be wired")
		}
	})

	t.Run("asset prune wires without mail, webhook, AI, or OAuth secrets", func(t *testing.T) {
		setSharedScopedWiringEnv(t)
		t.Setenv("R2_ACCESS_KEY_ID", "r2-access")
		t.Setenv("R2_SECRET_ACCESS_KEY", "r2-secret")
		t.Setenv("R2_BUCKET", "zmail-assets")
		t.Setenv("R2_ENDPOINT", "https://account.r2.cloudflarestorage.com")
		t.Setenv("R2_REGION", "auto")

		cfg, err := config.LoadRuntime(config.RuntimeScopeAsset)
		if err != nil {
			t.Fatalf("LoadRuntime(asset): %v", err)
		}
		application, err := InitApplicationWithConfig(cfg)
		if err != nil {
			t.Fatalf("InitApplicationWithConfig(asset): %v", err)
		}
		if application.AssetMaintainer == nil {
			t.Fatal("expected AssetMaintainer to be wired")
		}
	})
}

package config

import "testing"

func setSharedProductionConfigMapEnv(t *testing.T) {
	t.Helper()
	t.Setenv("APP_ENV", "production")
	t.Setenv("APP_URL", "https://app.example.com")
	t.Setenv("DB_ENABLED", "true")
	t.Setenv("DB_DRIVER", "postgres")
	t.Setenv("DB_HOST", "postgres.example.internal")
	t.Setenv("DB_PORT", "5432")
	t.Setenv("DB_NAME", "fastbuild")
	t.Setenv("DB_USERNAME", "fastbuild_app")
	t.Setenv("DB_PASSWORD", "runtime-secret-password")
	t.Setenv("DB_SSLMODE", "require")
	t.Setenv("QUEUE_DRIVER", "postgres")
	t.Setenv("OPTIONAL_STARTERS", "organization,notification,webhook,operator,asset")
	// Shared ConfigMap non-secret toggles whose paired secrets live in workload-scoped Secrets.
	t.Setenv("MAIL_PROVIDER", "resend")
	t.Setenv("MAIL_FROM", "noreply@example.com")
	t.Setenv("OBJECT_STORAGE_DRIVER", "r2")
	t.Setenv("AI_ENABLED", "true")
	t.Setenv("AI_DEFAULT_PROVIDER", "openai")
	t.Setenv("GOOGLE_OAUTH_CLIENT_ID", "shared-client-id.apps.googleusercontent.com")
	t.Setenv("OPERATOR_ALLOWED_ORIGINS", "https://admin.example.com")
	// Clear all workload secrets by default.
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
	t.Setenv("WEB_PUSH_VAPID_PUBLIC_KEY", "")
	t.Setenv("WEB_PUSH_VAPID_PRIVATE_KEY", "")
	t.Setenv("WEB_PUSH_SUBJECT", "")
}

func TestLoadDatabaseRuntimeOmitsUnrelatedStarterSecrets(t *testing.T) {
	setSharedProductionConfigMapEnv(t)
	t.Setenv("DB_USERNAME", "fastbuild_migrate")
	t.Setenv("DB_PASSWORD", "migrate-secret-password")
	t.Setenv("OPERATOR_ALLOWED_ORIGINS", "")

	// Full HTTP runtime validation must still fail closed without starter secrets.
	if _, err := Load(); err == nil {
		t.Fatal("expected full config.Load() to reject missing starter secrets in production")
	}

	// Database-only jobs (migrate, workflow worker/prune, auth-session prune) must load
	// even when shared ConfigMap toggles (MAIL_FROM, OBJECT_STORAGE_DRIVER=r2, AI_ENABLED=true,
	// GOOGLE_OAUTH_CLIENT_ID) are set without unrelated secrets mounted.
	cfg, err := LoadDatabaseRuntime()
	if err != nil {
		t.Fatalf("LoadDatabaseRuntime() failed without unrelated secrets: %v", err)
	}
	if cfg.Database.Username != "fastbuild_migrate" {
		t.Fatalf("expected DB_USERNAME=fastbuild_migrate, got %q", cfg.Database.Username)
	}
	if !cfg.Starters.Selected(StarterWebhook) || !cfg.Starters.Selected(StarterAsset) {
		t.Fatalf("expected OPTIONAL_STARTERS to remain populated for migrations, got %v", cfg.Starters.Optional)
	}
}

func TestLoadRuntimeNotificationWithSharedConfigMap(t *testing.T) {
	setSharedProductionConfigMapEnv(t)
	t.Setenv("RESEND_API_KEY", "re_live_notification_worker_key")
	t.Setenv("WEB_PUSH_VAPID_PUBLIC_KEY", "vapid-pub")
	t.Setenv("WEB_PUSH_VAPID_PRIVATE_KEY", "vapid-priv")
	t.Setenv("WEB_PUSH_SUBJECT", "mailto:ops@example.com")

	cfg, err := LoadRuntime(RuntimeScopeNotification)
	if err != nil {
		t.Fatalf("LoadRuntime(RuntimeScopeNotification) failed: %v", err)
	}
	if !cfg.Starters.Selected(StarterNotification) {
		t.Fatal("expected notification starter to remain selected")
	}
	if cfg.Starters.Selected(StarterWebhook) || cfg.Starters.Selected(StarterAsset) {
		t.Fatalf("expected unrelated starters to be excluded, got %v", cfg.Starters.Optional)
	}
	if cfg.ObjectStorage.Driver != "disabled" {
		t.Fatalf("expected ObjectStorage.Driver=disabled for notification worker, got %q", cfg.ObjectStorage.Driver)
	}
	if cfg.Email.ResendAPIKey != "re_live_notification_worker_key" {
		t.Fatalf("expected RESEND_API_KEY to be preserved")
	}
	if !cfg.WebPush.Configured() {
		t.Fatal("expected WebPush VAPID config to be preserved for notification worker")
	}

	// Missing RESEND_API_KEY while MAIL_FROM is set must still fail for notification worker.
	t.Setenv("RESEND_API_KEY", "")
	if _, err := LoadRuntime(RuntimeScopeNotification); err == nil {
		t.Fatal("expected notification scope to validate email config when MAIL_FROM is set")
	}
}

func TestLoadRuntimeWebhookWithSharedConfigMap(t *testing.T) {
	setSharedProductionConfigMapEnv(t)
	t.Setenv("WEBHOOK_ENCRYPTION_KEY", "0123456789abcdef0123456789abcdef")

	cfg, err := LoadRuntime(RuntimeScopeWebhook)
	if err != nil {
		t.Fatalf("LoadRuntime(RuntimeScopeWebhook) failed: %v", err)
	}
	if !cfg.Starters.Selected(StarterWebhook) || !cfg.Starters.Selected(StarterOrganization) {
		t.Fatalf("expected organization,webhook selected, got %v", cfg.Starters.Optional)
	}
	if cfg.Starters.Selected(StarterAsset) || cfg.Starters.Selected(StarterNotification) {
		t.Fatalf("expected unrelated starters excluded, got %v", cfg.Starters.Optional)
	}
	if cfg.ObjectStorage.Driver != "disabled" {
		t.Fatalf("expected ObjectStorage.Driver=disabled for webhook worker, got %q", cfg.ObjectStorage.Driver)
	}
	if cfg.Email.From != "" {
		t.Fatalf("expected unrelated Email config cleared for webhook worker, got %q", cfg.Email.From)
	}

	// Missing WEBHOOK_ENCRYPTION_KEY must still fail for webhook scope.
	t.Setenv("WEBHOOK_ENCRYPTION_KEY", "")
	if _, err := LoadRuntime(RuntimeScopeWebhook); err == nil {
		t.Fatal("expected webhook scope to reject missing WEBHOOK_ENCRYPTION_KEY")
	}
}

func TestLoadRuntimeAssetWithSharedConfigMap(t *testing.T) {
	setSharedProductionConfigMapEnv(t)
	t.Setenv("R2_ACCESS_KEY_ID", "r2-access")
	t.Setenv("R2_SECRET_ACCESS_KEY", "r2-secret")
	t.Setenv("R2_BUCKET", "zmail-assets")
	t.Setenv("R2_ENDPOINT", "https://account.r2.cloudflarestorage.com")
	t.Setenv("R2_REGION", "auto")

	cfg, err := LoadRuntime(RuntimeScopeAsset)
	if err != nil {
		t.Fatalf("LoadRuntime(RuntimeScopeAsset) failed: %v", err)
	}
	if !cfg.Starters.Selected(StarterAsset) {
		t.Fatalf("expected asset starter selected, got %v", cfg.Starters.Optional)
	}
	if cfg.Starters.Selected(StarterWebhook) {
		t.Fatalf("expected unrelated starters excluded, got %v", cfg.Starters.Optional)
	}
	if cfg.ObjectStorage.Driver != "r2" || cfg.R2.Bucket != "zmail-assets" {
		t.Fatalf("expected R2 object storage preserved, got driver=%q bucket=%q", cfg.ObjectStorage.Driver, cfg.R2.Bucket)
	}
	if cfg.Email.From != "" {
		t.Fatalf("expected unrelated Email config cleared for asset prune, got %q", cfg.Email.From)
	}

	// Missing R2 credentials must still fail for asset scope.
	t.Setenv("R2_SECRET_ACCESS_KEY", "")
	if _, err := LoadRuntime(RuntimeScopeAsset); err == nil {
		t.Fatal("expected asset scope to reject missing R2 credentials")
	}
}

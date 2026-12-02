package config

import "testing"

func TestLoadDatabaseRuntimeOmitsUnrelatedStarterSecrets(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("APP_URL", "https://app.example.com")
	t.Setenv("DB_ENABLED", "true")
	t.Setenv("DB_DRIVER", "postgres")
	t.Setenv("DB_HOST", "postgres.example.internal")
	t.Setenv("DB_PORT", "5432")
	t.Setenv("DB_NAME", "fastbuild")
	t.Setenv("DB_USERNAME", "fastbuild_migrate")
	t.Setenv("DB_PASSWORD", "migrate-secret-password")
	t.Setenv("DB_SSLMODE", "require")
	t.Setenv("QUEUE_DRIVER", "postgres")
	t.Setenv("OPTIONAL_STARTERS", "organization,notification,webhook,operator,asset")
	t.Setenv("WEBHOOK_ENCRYPTION_KEY", "")
	t.Setenv("R2_ACCESS_KEY_ID", "")
	t.Setenv("R2_SECRET_ACCESS_KEY", "")
	t.Setenv("R2_BUCKET", "")
	t.Setenv("R2_ENDPOINT", "")
	t.Setenv("OPERATOR_ALLOWED_ORIGINS", "")

	// Full HTTP runtime validation must still fail closed without starter secrets.
	if _, err := Load(); err == nil {
		t.Fatal("expected full config.Load() to reject missing starter secrets in production")
	}

	// Database-only jobs (migrate, workflow worker/prune, auth-session prune) must load
	// without mounting unrelated API or starter secrets.
	cfg, err := LoadDatabaseRuntime()
	if err != nil {
		t.Fatalf("LoadDatabaseRuntime() failed without starter secrets: %v", err)
	}
	if cfg.Database.Username != "fastbuild_migrate" {
		t.Fatalf("expected DB_USERNAME=fastbuild_migrate, got %q", cfg.Database.Username)
	}
	if !cfg.Starters.Selected(StarterWebhook) || !cfg.Starters.Selected(StarterAsset) {
		t.Fatalf("expected OPTIONAL_STARTERS to remain populated, got %v", cfg.Starters.Optional)
	}
}

package config

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestValidateBackupConfig(t *testing.T) {
	valid := BackupConfig{
		Enabled:          true,
		Endpoint:         "https://s3.example.com",
		Region:           "us-east-1",
		Bucket:           "zmail-prod-backups",
		Prefix:           "zmail-backups",
		AccessKeyID:      "AKIAEXAMPLE",
		SecretAccessKey:  "secret-example-value",
		EncryptionKey:    "0123456789abcdef0123456789abcdef",
		RetentionDaily:   7,
		RetentionWeekly:  4,
		ScheduleInterval: 24 * time.Hour,
		RequestTimeout:   5 * time.Minute,
	}

	if err := validateBackupConfig(valid, true); err != nil {
		t.Fatalf("expected valid production config, got error: %v", err)
	}

	// Disabled default is always accepted.
	if err := validateBackupConfig(BackupConfig{}, true); err != nil {
		t.Fatalf("expected zero config to pass: %v", err)
	}

	cases := []struct {
		name       string
		mutate     func(*BackupConfig)
		production bool
	}{
		{
			name:       "http rejected in production",
			mutate:     func(c *BackupConfig) { c.Endpoint = "http://127.0.0.1:9000" },
			production: true,
		},
		{
			name:       "endpoint with userinfo rejected",
			mutate:     func(c *BackupConfig) { c.Endpoint = "https://user:pass@s3.example.com" },
			production: false,
		},
		{
			name:       "missing bucket rejected",
			mutate:     func(c *BackupConfig) { c.Bucket = "" },
			production: false,
		},
		{
			name:       "missing access key rejected",
			mutate:     func(c *BackupConfig) { c.AccessKeyID = "" },
			production: false,
		},
		{
			name:       "missing secret key rejected",
			mutate:     func(c *BackupConfig) { c.SecretAccessKey = "" },
			production: false,
		},
		{
			name:       "short encryption key rejected",
			mutate:     func(c *BackupConfig) { c.EncryptionKey = "too-short" },
			production: false,
		},
		{
			name:       "traversal prefix rejected",
			mutate:     func(c *BackupConfig) { c.Prefix = "backups/../other" },
			production: false,
		},
		{
			name:       "zero daily retention rejected when enabled",
			mutate:     func(c *BackupConfig) { c.RetentionDaily = 0 },
			production: false,
		},
		{
			name:       "negative weekly retention rejected",
			mutate:     func(c *BackupConfig) { c.RetentionWeekly = -1 },
			production: false,
		},
		{
			name:       "too short schedule interval rejected",
			mutate:     func(c *BackupConfig) { c.ScheduleInterval = time.Minute },
			production: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := valid
			tc.mutate(&cfg)
			if err := validateBackupConfig(cfg, tc.production); err == nil {
				t.Fatalf("expected error for case %q, got nil", tc.name)
			}
		})
	}

	// HTTP allowed outside production (e.g., local MinIO).
	localMinIO := valid
	localMinIO.Endpoint = "http://127.0.0.1:9000"
	if err := validateBackupConfig(localMinIO, false); err != nil {
		t.Fatalf("expected http endpoint allowed outside production, got: %v", err)
	}
}

func TestBackupConfigRedactsSecrets(t *testing.T) {
	cfg := BackupConfig{
		Enabled:         true,
		Endpoint:        "https://s3.example.com",
		Region:          "auto",
		Bucket:          "zmail-backups",
		Prefix:          "prod",
		AccessKeyID:     "SUPER_SECRET_ACCESS_KEY_ID",
		SecretAccessKey: "SUPER_SECRET_ACCESS_KEY_VAL",
		EncryptionKey:   "SUPER_SECRET_ENCRYPTION_KEY_32CHARS",
	}

	raw, err := json.Marshal(cfg)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	encoded := string(raw)
	for _, secret := range []string{cfg.AccessKeyID, cfg.SecretAccessKey, cfg.EncryptionKey} {
		if strings.Contains(encoded, secret) {
			t.Fatalf("JSON output leaked secret %q", secret)
		}
		if strings.Contains(cfg.LogValue().String(), secret) {
			t.Fatalf("LogValue leaked secret %q", secret)
		}
	}
	if cfg.EndpointHost() != "s3.example.com" {
		t.Fatalf("unexpected endpoint host: %q", cfg.EndpointHost())
	}
}

func TestBackupConfigResolveAttachmentsDir(t *testing.T) {
	localObj := ObjectStorageConfig{Driver: "local", LocalRoot: "storage/objects"}
	r2Obj := ObjectStorageConfig{Driver: "r2", LocalRoot: "storage/objects"}

	// Explicit BACKUP_ATTACHMENTS_DIR takes precedence and is marked explicit=true.
	explicitCfg := BackupConfig{AttachmentsDir: " /var/lib/zmail/attachments "}
	dir, explicit := explicitCfg.ResolveAttachmentsDir(localObj)
	if dir != "/var/lib/zmail/attachments" || !explicit {
		t.Fatalf("expected explicit attachments dir, got dir=%q explicit=%v", dir, explicit)
	}

	// Implicit OBJECT_STORAGE_LOCAL_ROOT fallback is marked explicit=false.
	implicitCfg := BackupConfig{}
	dir, explicit = implicitCfg.ResolveAttachmentsDir(localObj)
	if dir != "storage/objects" || explicit {
		t.Fatalf("expected implicit local root fallback, got dir=%q explicit=%v", dir, explicit)
	}

	// Non-local object storage yields empty when BACKUP_ATTACHMENTS_DIR is unset.
	dir, explicit = implicitCfg.ResolveAttachmentsDir(r2Obj)
	if dir != "" || explicit {
		t.Fatalf("expected empty dir for r2 driver, got dir=%q explicit=%v", dir, explicit)
	}
}

package config

import (
	"fmt"
	"strings"
)

// RuntimeScope selects which configuration domains a CLI workload validates
// and retains so background workers and jobs sharing one ConfigMap do not
// require unrelated capability or starter secrets.
type RuntimeScope string

const (
	RuntimeScopeFull         RuntimeScope = "full"
	RuntimeScopeDatabase     RuntimeScope = "database"
	RuntimeScopeNotification RuntimeScope = "notification"
	RuntimeScopeWebhook      RuntimeScope = "webhook"
	RuntimeScopeAsset        RuntimeScope = "asset"
)

// LoadDatabaseRuntime loads the typed startup snapshot and validates only the
// database, queue, and session-lifecycle settings so migration, workflow, and
// session-retention jobs do not need unrelated API or starter secrets.
func LoadDatabaseRuntime() (*Config, error) {
	return LoadRuntime(RuntimeScopeDatabase)
}

// LoadRuntime loads the typed startup snapshot for a specific workload scope,
// validating only the capabilities that workload owns and clearing unrelated
// shared ConfigMap toggles so component wiring never requires unrelated secrets.
func LoadRuntime(scope RuntimeScope) (*Config, error) {
	cfg, err := loadConfig()
	if err != nil {
		return nil, err
	}

	switch scope {
	case RuntimeScopeFull:
		if err := validate(cfg); err != nil {
			return nil, err
		}
	case RuntimeScopeDatabase:
		if err := validateBaseRuntime(cfg); err != nil {
			return nil, err
		}
		clearAuthSecrets(cfg)
	case RuntimeScopeNotification:
		if err := validateBaseRuntime(cfg); err != nil {
			return nil, err
		}
		if err := validateEmailConfig(cfg.Email, cfg.App.Env); err != nil {
			return nil, err
		}
		clearAuthSecrets(cfg)
		cfg.ObjectStorage = ObjectStorageConfig{Driver: "disabled"}
		cfg.R2 = R2Config{}
		cfg.AI = AIConfig{}
		cfg.AITriage = AITriageConfig{}
		cfg.Webhook = WebhookConfig{}
		cfg.Asset = AssetConfig{}
		cfg.Operator = OperatorConfig{}
		cfg.Mailbox = MailboxConfig{}
		cfg.ExternalMail = ExternalMailConfig{}
		if cfg.Starters.Selected(StarterNotification) {
			cfg.Starters.Optional = []string{StarterNotification}
		} else {
			cfg.Starters.Optional = nil
		}
	case RuntimeScopeWebhook:
		if err := validateBaseRuntime(cfg); err != nil {
			return nil, err
		}
		webhookSelected := cfg.Starters.Selected(StarterWebhook)
		if err := validateWebhookConfig(cfg, webhookSelected); err != nil {
			return nil, err
		}
		clearAuthSecrets(cfg)
		cfg.ObjectStorage = ObjectStorageConfig{Driver: "disabled"}
		cfg.R2 = R2Config{}
		cfg.Email = EmailConfig{}
		cfg.WebPush = WebPushConfig{}
		cfg.AI = AIConfig{}
		cfg.AITriage = AITriageConfig{}
		cfg.Asset = AssetConfig{}
		cfg.Operator = OperatorConfig{}
		cfg.Mailbox = MailboxConfig{}
		cfg.ExternalMail = ExternalMailConfig{}
		if webhookSelected {
			cfg.Starters.Optional = []string{StarterOrganization, StarterWebhook}
		} else {
			cfg.Starters.Optional = nil
		}
	case RuntimeScopeAsset:
		if err := validateBaseRuntime(cfg); err != nil {
			return nil, err
		}
		assetSelected := cfg.Starters.Selected(StarterAsset)
		if err := validateObjectStorageConfig(cfg, assetSelected); err != nil {
			return nil, err
		}
		if err := validateAssetConfig(
			cfg.Asset,
			assetSelected,
			assetSelected && strings.TrimSpace(cfg.ObjectStorage.Driver) == "local",
		); err != nil {
			return nil, err
		}
		clearAuthSecrets(cfg)
		cfg.Email = EmailConfig{}
		cfg.WebPush = WebPushConfig{}
		cfg.AI = AIConfig{}
		cfg.AITriage = AITriageConfig{}
		cfg.Webhook = WebhookConfig{}
		cfg.Operator = OperatorConfig{}
		cfg.Mailbox = MailboxConfig{}
		cfg.ExternalMail = ExternalMailConfig{}
		if assetSelected {
			cfg.Starters.Optional = []string{StarterAsset}
		} else {
			cfg.Starters.Optional = nil
		}
	default:
		return nil, fmt.Errorf("unknown runtime config scope %q", scope)
	}

	GlobalConfig = cfg
	return cfg, nil
}

func validateBaseRuntime(cfg *Config) error {
	if err := cfg.ValidateDatabase(); err != nil {
		return err
	}
	if err := validateSessionLifecycleConfig(cfg.Authentication); err != nil {
		return err
	}
	return validateQueueConfig(cfg.Queue, cfg.Database.Enabled)
}

func clearAuthSecrets(cfg *Config) {
	cfg.Authentication.TOTPEncryptionKey = ""
	cfg.Authentication.GoogleClientID = ""
	cfg.Authentication.GoogleClientSecret = ""
}

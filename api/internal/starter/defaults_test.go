package starter

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/database/migrations"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

func TestDefaultManifestsRegisterDefaultAssets(t *testing.T) {
	registry := NewRegistry()

	manifests := DefaultManifests(nil)
	require.Len(t, manifests, 3)
	assert.Equal(t, "audit", manifests[0].Name())
	assert.Equal(t, "apikey", manifests[1].Name())
	assert.Equal(t, "user", manifests[2].Name())

	for _, manifest := range manifests {
		require.NoError(t, registry.ApplyManifest(manifest))
	}

	migrations := registry.Migrations()
	assert.Len(t, migrations, 16)
	assert.Contains(t, migrations, "2026_04_26_000000_create_audit_logs_table")
	assert.Contains(t, migrations, "2026_12_29_090000_add_user_identities")
	assert.Contains(t, migrations, "2026_04_27_000002_add_business_fields_to_audit_logs")
	retentionMigration, exists := migrations["2026_07_25_000000_add_audit_retention_index"]
	require.True(t, exists)
	assert.False(t, retentionMigration.WithinTransaction())
	assert.Contains(t, migrations, "2025_06_18_000000_create_users_table")
	assert.Contains(t, migrations, "2025_06_18_000001_seed_default_users")
	assert.Contains(t, migrations, "2026_04_27_000000_create_password_reset_tokens_table")
	assert.Contains(t, migrations, "2026_11_27_090000_create_registration_email_codes")
	assert.Contains(t, migrations, "2026_04_27_000001_add_unique_index_to_users_username")
	assert.Contains(t, migrations, "2026_04_27_000003_create_authentication_sessions_table")
	assert.Contains(t, migrations, "2026_10_04_000000_add_audience_to_authentication_sessions")
	assert.Contains(t, migrations, "2026_04_06_000000_create_api_keys_table")
	assert.Contains(t, migrations, "2026_11_23_090000_add_api_key_mode")
	assert.Contains(t, migrations, "2026_12_26_090000_add_api_key_restrictions")

	seeders := registry.Seeders()
	require.Len(t, seeders, 1)
	assert.Equal(t, "users", seeders[0].Name())
}

func TestConfiguredManifestsEnableOrganizationAdditively(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"organization"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 4)
	assert.Equal(t, "audit", manifests[0].Name())
	assert.Equal(t, "apikey", manifests[1].Name())
	assert.Equal(t, "user", manifests[2].Name())
	assert.Equal(t, "organization", manifests[3].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 29)
	assert.Contains(t, migrations, "2026_10_11_000000_create_rate_limit_buckets_table", "core migrations are selection independent")
	assert.Contains(t, migrations, "2026_12_26_090000_create_backup_runs_table", "core migrations are selection independent")
	assert.Contains(t, migrations, "2027_01_03_090000_add_organization_outbound_provider_policy")
	assert.Contains(t, migrations, "2027_01_05_090000_add_outbound_provider_rotation")
	organizationMigration, exists := migrations["2026_07_14_000000_create_organizations_tables"]
	require.True(t, exists)
	assert.True(t, organizationMigration.WithinTransaction())
	invitationMigration, exists := migrations["2026_07_15_000000_create_organization_invitations_table"]
	require.True(t, exists)
	assert.True(t, invitationMigration.WithinTransaction())
}

func TestConfiguredManifestsEnablePermissionAfterOrganization(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"permission", "organization"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 5)
	assert.Equal(t, "organization", manifests[3].Name())
	assert.Equal(t, "permission", manifests[4].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 30)
	permissionMigration, exists := migrations["2026_07_15_010000_create_permission_tables"]
	require.True(t, exists)
	assert.True(t, permissionMigration.WithinTransaction())
}

func TestConfiguredManifestsRequireOrganizationForPermission(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"permission"}}}

	_, err := ConfiguredManifests(cfg, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), `optional starter "permission" requires "organization"`)
}

func TestConfiguredManifestsRejectUnknownOptionalStarter(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"billing"}}}

	_, err := ConfiguredManifests(cfg, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "unknown optional starter")
}

func TestConfiguredManifestsEnableNotificationWithoutOrganization(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"notification"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 4)
	assert.Equal(t, "notification", manifests[3].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 22)
	assert.Contains(t, migrations, "2026_12_26_090000_create_backup_runs_table", "backup_runs is an infrastructure core migration")
	_, hasWebPush := migrations["2026_12_23_090000_add_web_push"]
	assert.True(t, hasWebPush, "web push belongs to the notification starter")
	notificationMigration, exists := migrations["2026_07_15_020000_create_notification_tables"]
	require.True(t, exists)
	assert.True(t, notificationMigration.WithinTransaction())
}

func TestConfiguredManifestsEnableAssetWithoutOrganization(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"asset"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 4)
	assert.Equal(t, "asset", manifests[3].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 20)
	assert.Contains(t, migrations, "2026_12_26_090000_create_backup_runs_table", "backup_runs is an infrastructure core migration")
	assetMigration, exists := migrations["2026_07_15_030000_create_assets_table"]
	require.True(t, exists)
	assert.True(t, assetMigration.WithinTransaction())
}

func TestConfiguredManifestsEnableSettingAfterOrganization(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"setting", "organization"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 5)
	assert.Equal(t, "organization", manifests[3].Name())
	assert.Equal(t, "setting", manifests[4].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 30)
	settingMigration, exists := migrations["2026_07_15_040000_create_settings_table"]
	require.True(t, exists)
	assert.True(t, settingMigration.WithinTransaction())
}

func TestConfiguredManifestsRequireOrganizationForSetting(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"setting"}}}

	_, err := ConfiguredManifests(cfg, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), `optional starter "setting" requires "organization"`)
}

func TestConfiguredManifestsEnableUsageAfterOrganization(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"usage", "organization"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 5)
	assert.Equal(t, "organization", manifests[3].Name())
	assert.Equal(t, "usage", manifests[4].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 30)
	usageMigration, exists := migrations["2026_07_15_050000_create_usage_tables"]
	require.True(t, exists)
	assert.True(t, usageMigration.WithinTransaction())
}

func TestConfiguredManifestsRequireOrganizationForUsage(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"usage"}}}

	_, err := ConfiguredManifests(cfg, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), `optional starter "usage" requires "organization"`)
}

func TestConfiguredManifestsEnableWebhookAfterOrganization(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"webhook", "organization"}}}

	manifests, err := ConfiguredManifests(cfg, nil)
	require.NoError(t, err)
	require.Len(t, manifests, 5)
	assert.Equal(t, "organization", manifests[3].Name())
	assert.Equal(t, "webhook", manifests[4].Name())

	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	assert.Len(t, migrations, 31)
	webhookMigration, exists := migrations["2026_07_15_060000_create_webhook_tables"]
	require.True(t, exists)
	assert.True(t, webhookMigration.WithinTransaction())
}

func TestConfiguredManifestsRequireOrganizationForWebhook(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"webhook"}}}

	_, err := ConfiguredManifests(cfg, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), `optional starter "webhook" requires "organization"`)
}

func TestConfiguredManifestsRequireOrganizationForMailbox(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: []string{"mailbox"}}}

	_, err := ConfiguredManifests(cfg, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), `optional starter "mailbox" requires "organization"`)

	cfg = &config.Config{Starters: config.StarterConfig{Optional: []string{"mailbox", "organization"}}}
	migrations, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	for _, name := range []string{
		"2026_11_16_100000_create_mailbox_tables",
		"2026_11_16_110000_add_mail_message_idempotency",
		"2026_11_17_090000_move_mailboxes_to_organizations",
	} {
		assert.Contains(t, migrations, name)
	}
}

// A migration that no starter or core list owns is never applied by `migrate`, so every
// registered migration must be selected when every optional starter is enabled.
func TestEveryRegisteredMigrationHasAnOwner(t *testing.T) {
	cfg := &config.Config{Starters: config.StarterConfig{Optional: config.StarterNames()[3:]}}
	selected, err := ConfiguredMigrations(cfg)
	require.NoError(t, err)
	for _, name := range migrations.Names() {
		assert.Contains(t, selected, name, "migration %s is registered but no starter owns it", name)
	}
}

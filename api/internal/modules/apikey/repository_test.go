package apikey

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/domain"
	testplatform "github.com/fastagi/zmail/api/internal/infra/testing"
	"github.com/fastagi/zmail/api/internal/modules/user"
)

func newAPIKeyRepositoryTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	return testplatform.OpenPostgres(t, nil, &user.UserPO{}, &APIKeyPO{})
}

func createAPIKeyTestUser(t *testing.T, db *gorm.DB, username string) uint {
	t.Helper()
	po := &user.UserPO{
		Username: username,
		Email:    username + "@example.com",
		Password: "not-used",
		Status:   int(domain.UserStatusActive),
	}
	require.NoError(t, db.Create(po).Error)
	return po.ID
}

func TestRepositoryStaleUsageWriteCannotClearRevocation(t *testing.T) {
	db := newAPIKeyRepositoryTestDB(t)
	repo := NewRepository(db)
	userID := createAPIKeyTestUser(t, db, "stale-usage")
	key := &domain.APIKey{
		UserID:    userID,
		Name:      "deploy",
		KeyPrefix: "fastbuild_test",
		KeyHash:   "hash",
		Scopes:    []string{"models:invoke"},
	}
	require.NoError(t, repo.Create(context.Background(), key))

	stale, err := repo.FindByHash(context.Background(), key.KeyHash)
	require.NoError(t, err)
	revokedAt := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	changed, err := repo.Revoke(context.Background(), key.UserID, key.ID, revokedAt)
	require.NoError(t, err)
	assert.True(t, changed)

	usedAt := revokedAt.Add(time.Second)
	require.NoError(t, repo.RecordUse(
		context.Background(),
		stale.ID,
		usedAt,
		usedAt.Add(-time.Minute),
	))

	stored, err := repo.FindByHash(context.Background(), key.KeyHash)
	require.NoError(t, err)
	require.NotNil(t, stored.RevokedAt)
	assert.True(t, revokedAt.Equal(*stored.RevokedAt))
	assert.Nil(t, stored.LastUsedAt)
}

func TestAPIKeyScopesUseStructuredStorage(t *testing.T) {
	po, err := newAPIKeyPO(&domain.APIKey{Scopes: []string{"models:invoke", "models:read"}})
	require.NoError(t, err)
	assert.Equal(t, `["models:invoke","models:read"]`, po.Scopes)
}

func TestAPIKeyScopesReadStructuredAndLegacyStorage(t *testing.T) {
	tests := []struct {
		name   string
		stored string
		want   []string
	}{
		{
			name:   "structured",
			stored: `["models:invoke","models:read"]`,
			want:   []string{"models:invoke", "models:read"},
		},
		{
			name:   "legacy comma separated",
			stored: "models:invoke, models:read",
			want:   []string{"models:invoke", "models:read"},
		},
		{
			name:   "empty",
			stored: "",
			want:   []string{},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			key, err := (&APIKeyPO{Scopes: tt.stored}).toDomain()
			require.NoError(t, err)
			assert.Equal(t, tt.want, key.Scopes)
		})
	}
}

func TestAPIKeyScopesRejectMalformedStructuredStorage(t *testing.T) {
	_, err := (&APIKeyPO{Scopes: `["models:read"`}).toDomain()
	require.Error(t, err)
}

func TestRepositoryRecordUseIsThrottled(t *testing.T) {
	db := newAPIKeyRepositoryTestDB(t)
	repo := NewRepository(db)
	userID := createAPIKeyTestUser(t, db, "throttle")
	key := &domain.APIKey{
		UserID:    userID,
		Name:      "deploy",
		KeyPrefix: "fastbuild_throttle",
		KeyHash:   "throttle-hash",
		Scopes:    []string{"models:invoke"},
	}
	require.NoError(t, repo.Create(context.Background(), key))

	firstUse := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	require.NoError(t, repo.RecordUse(context.Background(), key.ID, firstUse, firstUse.Add(-time.Minute)))
	secondUse := firstUse.Add(30 * time.Second)
	require.NoError(t, repo.RecordUse(context.Background(), key.ID, secondUse, secondUse.Add(-time.Minute)))

	stored, err := repo.FindByHash(context.Background(), key.KeyHash)
	require.NoError(t, err)
	require.NotNil(t, stored.LastUsedAt)
	assert.True(t, firstUse.Equal(*stored.LastUsedAt))
}

func TestRepositoryRevokeIsOwnedAndIdempotent(t *testing.T) {
	db := newAPIKeyRepositoryTestDB(t)
	repo := NewRepository(db)
	userID := createAPIKeyTestUser(t, db, "owned")
	otherUserID := createAPIKeyTestUser(t, db, "other")
	key := &domain.APIKey{
		UserID:    userID,
		Name:      "deploy",
		KeyPrefix: "fastbuild_owned",
		KeyHash:   "owned-hash",
		Scopes:    []string{"models:invoke"},
	}
	require.NoError(t, repo.Create(context.Background(), key))

	_, err := repo.Revoke(context.Background(), otherUserID, key.ID, time.Now())
	assert.ErrorIs(t, err, domain.ErrAPIKeyNotFound)

	revokedAt := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	changed, err := repo.Revoke(context.Background(), key.UserID, key.ID, revokedAt)
	require.NoError(t, err)
	assert.True(t, changed)

	changed, err = repo.Revoke(context.Background(), key.UserID, key.ID, revokedAt.Add(time.Hour))
	require.NoError(t, err)
	assert.False(t, changed)

	stored, err := repo.FindByHash(context.Background(), key.KeyHash)
	require.NoError(t, err)
	require.NotNil(t, stored.RevokedAt)
	assert.True(t, revokedAt.Equal(*stored.RevokedAt))
}

func TestRepositoryPersistsKeyMode(t *testing.T) {
	db := newAPIKeyRepositoryTestDB(t)
	repo := NewRepository(db)
	userID := createAPIKeyTestUser(t, db, "mode")
	testKey := &domain.APIKey{UserID: userID, Name: "sandbox", KeyPrefix: "fastbuild_test_ab12cd34", KeyHash: "hash-test", Mode: domain.APIKeyModeTest}
	liveKey := &domain.APIKey{UserID: userID, Name: "deploy", KeyPrefix: "fastbuild_ab12cd34", KeyHash: "hash-live"}
	require.NoError(t, repo.Create(context.Background(), testKey))
	require.NoError(t, repo.Create(context.Background(), liveKey))

	stored, err := repo.FindByHash(context.Background(), "hash-test")
	require.NoError(t, err)
	assert.Equal(t, domain.APIKeyModeTest, stored.Mode)
	stored, err = repo.FindByHash(context.Background(), "hash-live")
	require.NoError(t, err)
	assert.Equal(t, domain.APIKeyModeLive, stored.Mode, "an unset mode is stored as live")
}

func TestRepositoryPersistsKeyRestriction(t *testing.T) {
	db := newAPIKeyRepositoryTestDB(t)
	repo := NewRepository(db)
	userID := createAPIKeyTestUser(t, db, "restriction")
	organizationID := uint(5)
	bound := &domain.APIKey{
		UserID: userID, Name: "bound", KeyPrefix: "zmail_ab12cd34", KeyHash: "hash-bound",
		OrganizationID: &organizationID, SendingDomains: []string{"acme.example"},
	}
	open := &domain.APIKey{UserID: userID, Name: "open", KeyPrefix: "zmail_cd34ef56", KeyHash: "hash-open"}
	require.NoError(t, repo.Create(context.Background(), bound))
	require.NoError(t, repo.Create(context.Background(), open))

	stored, err := repo.FindByHash(context.Background(), "hash-bound")
	require.NoError(t, err)
	require.NotNil(t, stored.OrganizationID)
	assert.Equal(t, organizationID, *stored.OrganizationID)
	assert.Equal(t, []string{"acme.example"}, stored.SendingDomains)

	stored, err = repo.FindByHash(context.Background(), "hash-open")
	require.NoError(t, err)
	assert.Nil(t, stored.OrganizationID)
	assert.Nil(t, stored.SendingDomains, "an unrestricted key stays unrestricted when read back")
	var raw struct{ SendingDomains *string }
	require.NoError(t, db.Raw(`SELECT sending_domains FROM api_keys WHERE key_hash = 'hash-open'`).Scan(&raw).Error)
	assert.Nil(t, raw.SendingDomains, "unrestricted is stored as NULL, never as an empty list")
}

func TestRepositoryFindByHashEnforcesActiveOwner(t *testing.T) {
	db := newAPIKeyRepositoryTestDB(t)
	repo := NewRepository(db)
	ctx := context.Background()

	activeUserID := createAPIKeyTestUser(t, db, "active-owner")
	activeKey := &domain.APIKey{
		UserID:    activeUserID,
		Name:      "active",
		KeyPrefix: "zmail_actv1234",
		KeyHash:   "hash-active-owner",
		Scopes:    []string{"mail:send"},
	}
	require.NoError(t, repo.Create(ctx, activeKey))

	revokedKey := &domain.APIKey{
		UserID:    activeUserID,
		Name:      "revoked",
		KeyPrefix: "zmail_revk1234",
		KeyHash:   "hash-revoked-owner",
		Scopes:    []string{"mail:send"},
	}
	require.NoError(t, repo.Create(ctx, revokedKey))
	_, err := repo.Revoke(ctx, activeUserID, revokedKey.ID, time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC))
	require.NoError(t, err)

	// Active user succeeds.
	found, err := repo.FindByHash(ctx, activeKey.KeyHash)
	require.NoError(t, err)
	assert.Equal(t, activeKey.ID, found.ID)

	// Disabling the owner rejects active keys with ErrAccountDisabled, while already-revoked keys
	// still return their revoked record so Validate reports ErrAPIKeyRevoked.
	require.NoError(t, db.Model(&user.UserPO{}).Where("id = ?", activeUserID).Update("status", int(domain.UserStatusDisabled)).Error)
	_, err = repo.FindByHash(ctx, activeKey.KeyHash)
	require.ErrorIs(t, err, domain.ErrAccountDisabled)

	foundRevoked, err := repo.FindByHash(ctx, revokedKey.KeyHash)
	require.NoError(t, err)
	require.NotNil(t, foundRevoked.RevokedAt)

	// Re-enabling the owner restores key lookups.
	require.NoError(t, db.Model(&user.UserPO{}).Where("id = ?", activeUserID).Update("status", int(domain.UserStatusActive)).Error)
	found, err = repo.FindByHash(ctx, activeKey.KeyHash)
	require.NoError(t, err)
	assert.Equal(t, activeKey.ID, found.ID)

	// Soft-deleting the owner invalidates the key.
	require.NoError(t, db.Delete(&user.UserPO{}, activeUserID).Error)
	_, err = repo.FindByHash(ctx, activeKey.KeyHash)
	require.ErrorIs(t, err, domain.ErrAPIKeyInvalid)

	// A key referencing a missing owner row is invalid.
	orphanKey := &domain.APIKey{
		UserID:    999999,
		Name:      "orphan",
		KeyPrefix: "zmail_orph1234",
		KeyHash:   "hash-orphan-owner",
		Scopes:    []string{"mail:send"},
	}
	require.NoError(t, repo.Create(ctx, orphanKey))
	_, err = repo.FindByHash(ctx, orphanKey.KeyHash)
	require.ErrorIs(t, err, domain.ErrAPIKeyInvalid)

	// A soft-deleted API key is not found even when the owner is active.
	softDeletedKeyOwner := createAPIKeyTestUser(t, db, "soft-deleted-key-owner")
	deletedKey := &domain.APIKey{
		UserID:    softDeletedKeyOwner,
		Name:      "deleted",
		KeyPrefix: "zmail_delk1234",
		KeyHash:   "hash-deleted-key",
		Scopes:    []string{"mail:send"},
	}
	require.NoError(t, repo.Create(ctx, deletedKey))
	require.NoError(t, db.Delete(&APIKeyPO{}, deletedKey.ID).Error)
	_, err = repo.FindByHash(ctx, deletedKey.KeyHash)
	require.ErrorIs(t, err, gorm.ErrRecordNotFound)
}

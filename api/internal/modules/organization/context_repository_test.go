package organization

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/modules/user"
)

func TestRepositoryResolvesOrganizationContextInOneQuery(t *testing.T) {
	db, repo, organizationID, memberships := createOrganizationMembershipFixture(t)
	queryCount := 0
	require.NoError(t, db.Callback().Query().Before("gorm:query").Register(
		"organization_context:count_queries",
		func(*gorm.DB) { queryCount++ },
	))

	resolved, err := repo.ResolveContext(
		context.Background(),
		organizationID,
		memberships["admin"].UserID,
	)
	require.NoError(t, err)
	require.NotNil(t, resolved)
	assert.Equal(t, 1, queryCount)
	assert.Equal(t, organizationID, resolved.OrganizationID)
	assert.Equal(t, "Member Org", resolved.OrganizationName)
	assert.Equal(t, "member-org", resolved.OrganizationSlug)
	assert.Equal(t, memberships["admin"].ID, resolved.MembershipID)
	assert.Equal(t, memberships["admin"].UserID, resolved.UserID)
	assert.Equal(t, domain.OrganizationRoleAdmin, resolved.Role)
	assert.True(t, resolved.IsValid())

	queryCount = 0
	_, err = repo.ResolveContext(context.Background(), organizationID, 999999)
	require.ErrorIs(t, err, domain.ErrOrganizationNotFound)
	assert.Equal(t, 1, queryCount)
}

func TestRepositoryResolveContextRejectsInvalidInputAndMissingDatabase(t *testing.T) {
	db := newOrganizationRepositoryTestDB(t)
	repo := NewRepository(db)

	_, err := repo.ResolveContext(context.Background(), 0, 1)
	require.ErrorIs(t, err, domain.ErrInvalidInput)

	_, err = NewRepository(nil).ResolveContext(context.Background(), 1, 1)
	require.ErrorIs(t, err, domain.ErrServiceUnavailable)
}

func TestRepositoryResolveContextRejectsDisabledAndDeletedUsers(t *testing.T) {
	db, repo, organizationID, memberships := createOrganizationMembershipFixture(t)
	ctx := context.Background()
	adminID := memberships["admin"].UserID

	queryCount := 0
	require.NoError(t, db.Callback().Query().Before("gorm:query").Register(
		"organization_context:count_disabled_queries",
		func(*gorm.DB) { queryCount++ },
	))

	// Disabled user is rejected with ErrAccountDisabled in one query (even if the org is suspended).
	now := time.Now().UTC()
	require.NoError(t, db.Model(&user.UserPO{}).Where("id = ?", adminID).Update("status", int(domain.UserStatusDisabled)).Error)
	require.NoError(t, db.Model(&OrganizationPO{}).Where("id = ?", organizationID).Update("suspended_at", now).Error)

	queryCount = 0
	_, err := repo.ResolveContext(ctx, organizationID, adminID)
	require.ErrorIs(t, err, domain.ErrAccountDisabled)
	assert.Equal(t, 1, queryCount)

	// Re-enabling restores suspension check, and unsuspending restores normal access.
	require.NoError(t, db.Model(&user.UserPO{}).Where("id = ?", adminID).Update("status", int(domain.UserStatusActive)).Error)
	_, err = repo.ResolveContext(ctx, organizationID, adminID)
	require.ErrorIs(t, err, domain.ErrOrganizationSuspended)

	require.NoError(t, db.Model(&OrganizationPO{}).Where("id = ?", organizationID).Update("suspended_at", nil).Error)
	resolved, err := repo.ResolveContext(ctx, organizationID, adminID)
	require.NoError(t, err)
	assert.Equal(t, adminID, resolved.UserID)

	// Soft-deleted user is rejected with ErrOrganizationNotFound in one query.
	require.NoError(t, db.Delete(&user.UserPO{}, adminID).Error)
	queryCount = 0
	_, err = repo.ResolveContext(ctx, organizationID, adminID)
	require.ErrorIs(t, err, domain.ErrOrganizationNotFound)
	assert.Equal(t, 1, queryCount)
}

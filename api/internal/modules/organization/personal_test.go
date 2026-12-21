package organization

import (
	"context"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/domain"
)

func TestEnsurePersonalReturnsOneSpacePerAccount(t *testing.T) {
	db := newOrganizationRepositoryTestDB(t)
	svc := newOrganizationService(NewRepository(db))
	ada := createOrganizationTestUser(t, db, "ada")
	ben := createOrganizationTestUser(t, db, "ben")

	ids := make([]uint, 4)
	errs := make([]error, 4)
	var wait sync.WaitGroup
	for index := range ids {
		wait.Go(func() {
			membership, _, err := svc.EnsurePersonal(context.Background(), ada)
			if errs[index] = err; err == nil {
				ids[index] = membership.OrganizationID
			}
		})
	}
	wait.Wait()
	for index := range ids {
		require.NoError(t, errs[index])
		assert.Equal(t, ids[0], ids[index], "concurrent first visits share one space")
	}

	other, created, err := svc.EnsurePersonal(context.Background(), ben)
	require.NoError(t, err)
	assert.True(t, created)
	assert.NotEqual(t, ids[0], other.OrganizationID)
	assert.Equal(t, domain.OrganizationRoleOwner, other.Role)
	assert.True(t, other.Organization.IsPersonal())

	_, err = svc.Get(context.Background(), ben, ids[0])
	require.ErrorIs(t, err, domain.ErrOrganizationNotFound, "another account cannot see it")
}

func TestPersonalSpaceCannotGainMembers(t *testing.T) {
	db := newOrganizationRepositoryTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo, repo, nil, InvitationPolicy{}, nil)
	ada := createOrganizationTestUser(t, db, "ada")
	ben := createOrganizationTestUser(t, db, "ben")
	personal, _, err := svc.EnsurePersonal(context.Background(), ada)
	require.NoError(t, err)

	_, err = svc.Invite(context.Background(), ada, personal.OrganizationID, &CreateOrganizationInvitationRequest{
		Email: "ben@example.com", Role: domain.OrganizationRoleMember,
	})
	require.ErrorIs(t, err, domain.ErrOrganizationPersonal)
	_, err = svc.GrantAdmin(context.Background(), personal.OrganizationID, ben)
	require.ErrorIs(t, err, domain.ErrOrganizationPersonal)
}

func TestAccountDeletionClosesThePersonalSpaceAndStillProtectsTeams(t *testing.T) {
	db := newOrganizationRepositoryTestDB(t)
	svc := newOrganizationService(NewRepository(db))
	ctx := context.Background()
	ada := createOrganizationTestUser(t, db, "ada")
	personal, _, err := svc.EnsurePersonal(ctx, ada)
	require.NoError(t, err)

	require.NoError(t, svc.CheckAccountDeletion(ctx, ada), "a personal space never blocks deletion")
	require.NoError(t, svc.CleanAccountDeletion(ctx, ada))
	require.NoError(t, svc.CleanAccountDeletion(ctx, ada), "nothing is left to close")
	_, err = svc.Get(ctx, ada, personal.OrganizationID)
	require.ErrorIs(t, err, domain.ErrOrganizationNotFound)
	var closed OrganizationPO
	require.NoError(t, db.First(&closed, personal.OrganizationID).Error)
	assert.NotNil(t, closed.SuspendedAt)

	_, err = svc.Create(ctx, ada, &CreateOrganizationRequest{Name: "Acme"})
	require.NoError(t, err)
	require.ErrorIs(t, svc.CheckAccountDeletion(ctx, ada), domain.ErrOrganizationOwnershipTransferRequired)
}

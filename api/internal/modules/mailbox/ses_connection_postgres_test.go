package mailbox

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/database/migrations"
	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/migration"
	testplatform "github.com/fastagi/zmail/api/internal/infra/testing"
)

// openMigratedRepository opens a disposable PostgreSQL schema with every versioned migration.
func openMigratedRepository(t *testing.T) (*repository, *gorm.DB) {
	t.Helper()
	db := testplatform.OpenPostgres(t, &gorm.Config{TranslateError: true})
	migrator := migration.NewMigrator(migration.NewDatabaseRepository(db, "migrations"), db, nil)
	migrator.RegisterMany(migrations.All())
	_, err := migrator.Run(migration.MigratorOptions{})
	require.NoError(t, err)
	for _, statement := range []string{
		`INSERT INTO users (id, username, email, password, created_at, updated_at) VALUES (901, 'ses-owner', 'ses-owner@example.com', 'x', now(), now())`,
		`INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at) VALUES (10, 'Acme', 'acme', 901, now(), now()), (11, 'Beta', 'beta', 901, now(), now())`,
	} {
		require.NoError(t, db.Exec(statement).Error)
	}
	return NewRepository(db), db
}

func testSESConnectionRow(org uint, id string) *SESConnection {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	return &SESConnection{
		ID: id, OrganizationID: org, Region: "eu-west-1", AccessKeyCipher: "key-cipher", AccessKeyLast4: "WXYZ",
		SecretCipher: "secret-cipher", SendingEnabled: true, Max24HourSend: 200, MaxSendRate: 1,
		VerifiedAt: now, CreatedBy: 901, CreatedAt: now, UpdatedAt: now,
	}
}

func TestSESConnectionRepositoryLifecyclePostgres(t *testing.T) {
	repo, _ := openMigratedRepository(t)
	ctx := context.Background()

	missing, err := repo.findSESConnection(ctx, 10)
	require.NoError(t, err)
	assert.Nil(t, missing)

	first := testSESConnectionRow(10, "22222222-2222-2222-2222-222222222222")
	require.NoError(t, repo.saveSESConnection(ctx, first))
	assert.Equal(t, "22222222-2222-2222-2222-222222222222", first.ID)

	// A second save for the organization replaces credentials in place and keeps the stored ID.
	rotated := testSESConnectionRow(10, "33333333-3333-3333-3333-333333333333")
	rotated.AccessKeyCipher, rotated.AccessKeyLast4, rotated.ConfigurationSet, rotated.SendingEnabled = "key-cipher-2", "9876", "tracking", false
	require.NoError(t, repo.saveSESConnection(ctx, rotated))
	assert.Equal(t, first.ID, rotated.ID)
	stored, err := repo.findSESConnection(ctx, 10)
	require.NoError(t, err)
	require.NotNil(t, stored)
	assert.Equal(t, "key-cipher-2", stored.AccessKeyCipher)
	assert.Equal(t, "9876", stored.AccessKeyLast4)
	assert.Equal(t, "tracking", stored.ConfigurationSet)
	assert.False(t, stored.SendingEnabled)
	assert.Equal(t, 200.0, stored.Max24HourSend)

	other := testSESConnectionRow(11, "44444444-4444-4444-4444-444444444444")
	require.NoError(t, repo.saveSESConnection(ctx, other))

	// Bind a domain; setups and checks writing the domain keep the binding.
	mailDomain := &domain.MailDomain{OrganizationID: 10, Name: "mail.acme.test", ZoneID: "z", ZoneName: "acme.test", CreatedBy: 901}
	require.NoError(t, repo.CreateDomain(ctx, mailDomain, domain.MaxMailDomainsPerOrganization))
	require.NoError(t, repo.setDomainSESConnection(ctx, 10, mailDomain.ID, &first.ID))
	require.ErrorIs(t, repo.setDomainSESConnection(ctx, 11, mailDomain.ID, &other.ID), ErrMailDomainNotFound,
		"another organization cannot bind the domain")
	unknown := "55555555-5555-5555-5555-555555555555"
	require.ErrorIs(t, repo.setDomainSESConnection(ctx, 10, mailDomain.ID, &unknown), ErrMailSESConnectionNotFound)

	found, err := repo.FindDomain(ctx, 10, mailDomain.ID)
	require.NoError(t, err)
	require.NotNil(t, found.SESConnectionID)
	assert.Equal(t, first.ID, *found.SESConnectionID)
	found.SESConnectionID = nil
	found.Status = domain.MailDomainStatusVerified
	require.NoError(t, repo.UpdateDomain(ctx, found))
	byName, err := repo.FindDomainByName(ctx, "mail.acme.test")
	require.NoError(t, err)
	require.NotNil(t, byName.SESConnectionID, "UpdateDomain never writes the binding")

	bound, err := repo.listSESBoundDomains(ctx, 10, first.ID)
	require.NoError(t, err)
	assert.Equal(t, []SESBoundDomain{{ID: mailDomain.ID, Name: "mail.acme.test"}}, bound)

	require.ErrorIs(t, repo.deleteSESConnection(ctx, 10, first.ID), ErrMailSESConnectionInUse)
	require.NoError(t, repo.setDomainSESConnection(ctx, 10, mailDomain.ID, nil))
	require.ErrorIs(t, repo.deleteSESConnection(ctx, 11, first.ID), ErrMailSESConnectionNotFound,
		"another organization cannot delete the connection")
	require.NoError(t, repo.deleteSESConnection(ctx, 10, first.ID))
	gone, err := repo.findSESConnection(ctx, 10)
	require.NoError(t, err)
	assert.Nil(t, gone)
	stillThere, err := repo.findSESConnection(ctx, 11)
	require.NoError(t, err)
	assert.NotNil(t, stillThere)
}

func TestSESConnectionRepositoryConcurrentFirstConnectsKeepOneRowPostgres(t *testing.T) {
	repo, db := openMigratedRepository(t)
	ctx := context.Background()
	ids := []string{"66666666-6666-6666-6666-666666666666", "77777777-7777-7777-7777-777777777777", "88888888-8888-8888-8888-888888888888"}
	errs := make(chan error, len(ids))
	for _, id := range ids {
		go func() { errs <- repo.saveSESConnection(ctx, testSESConnectionRow(10, id)) }()
	}
	for range ids {
		require.NoError(t, <-errs)
	}
	var rows int64
	require.NoError(t, db.Raw(`SELECT count(*) FROM mail_ses_connections WHERE organization_id = 10`).Scan(&rows).Error)
	assert.Equal(t, int64(1), rows)
}

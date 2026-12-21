package migrations

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	testplatform "github.com/fastagi/zmail/api/internal/infra/testing"
)

func TestOrganizationKindBackfillsOnlyUnsharedPersonalOrganizations(t *testing.T) {
	db := testplatform.OpenPostgres(t, nil)
	migrateAll(t, db)
	migrated := dumpSchema(t, db)
	require.NoError(t, (&addOrganizationKind{}).Down(db))

	exec := func(statement string) {
		t.Helper()
		require.NoError(t, db.Exec(statement).Error)
	}
	exec(`INSERT INTO users (id, username, email, password, created_at, updated_at) VALUES
		(901, 'ada', 'ada@example.com', 'x', now(), now()), (902, 'ben', 'ben@example.com', 'x', now(), now())`)
	exec(`INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at) VALUES
		(10, 'Personal', 'p-10', 901, now() - interval '3 days', now()),
		(11, 'Personal', 'p-11', 901, now() - interval '2 days', now()),
		(12, 'Acme', 'acme', 901, now() - interval '9 days', now()),
		(13, 'Personal', 'p-13', 902, now() - interval '3 days', now()),
		(14, 'Personal', 'p-14', 902, now() - interval '2 days', now())`)
	exec(`INSERT INTO organization_memberships (organization_id, user_id, role, created_at, updated_at) VALUES
		(10, 901, 'owner', now(), now()), (11, 901, 'owner', now(), now()), (12, 901, 'owner', now(), now()),
		(13, 902, 'owner', now(), now()), (13, 901, 'member', now(), now()), (14, 902, 'owner', now(), now())`)
	exec(`INSERT INTO organization_invitations (organization_id, invited_by, email, role, token_hash, expires_at, created_at, updated_at)
		VALUES (14, 902, 'x@example.com', 'member', 'hash', now(), now(), now())`)

	require.NoError(t, (&addOrganizationKind{}).Up(db))
	assert.Equal(t, migrated, dumpSchema(t, db))

	var personal []uint
	require.NoError(t, db.Raw(`SELECT id FROM organizations WHERE kind = 'personal' ORDER BY id`).Scan(&personal).Error)
	assert.Equal(t, []uint{10}, personal, "the oldest unshared one; never a shared, invited-to, or renamed one")
	require.Error(t, db.Exec(`UPDATE organizations SET kind = 'personal' WHERE id = 11`).Error, "one personal space per account")
}

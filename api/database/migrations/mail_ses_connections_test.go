package migrations

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const sesConnectionInsert = `INSERT INTO mail_ses_connections (id, organization_id, region, access_key_cipher, access_key_last4, secret_cipher, verified_at, created_by)
	VALUES (?, ?, 'eu-west-1', 'key-cipher', 'WXYZ', 'secret-cipher', now(), 901)`

// TestMailSESConnectionsConstraints: one connection per organization, a bound domain keeps its
// connection from being deleted, and deleting the organization removes the connection.
func TestMailSESConnectionsConstraints(t *testing.T) {
	db, exec := mailClientFixture(t)
	first, second := "22222222-2222-2222-2222-222222222222", "33333333-3333-3333-3333-333333333333"
	exec(sesConnectionInsert, first, 10)
	assert.Error(t, db.Exec(sesConnectionInsert, second, 10).Error, "an organization holds one connection")

	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, status, created_by, ses_connection_id, created_at, updated_at)
		VALUES (1, 10, 'mail.example', 'z', 'mail.example', 'verified', 901, ?, now(), now())`, first)
	assert.Error(t, db.Exec(`DELETE FROM mail_ses_connections WHERE id = ?`, first).Error,
		"a connection that still sends for a domain cannot be deleted")

	exec(`UPDATE mail_domains SET ses_connection_id = NULL WHERE id = 1`)
	exec(`DELETE FROM mail_ses_connections WHERE id = ?`, first)

	exec(`INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at) VALUES (11, 'Beta', 'beta', 901, now(), now())`)
	exec(sesConnectionInsert, second, 11)
	exec(`DELETE FROM organizations WHERE id = 11`)
	var left int64
	require.NoError(t, db.Raw(`SELECT count(*) FROM mail_ses_connections`).Scan(&left).Error)
	assert.Zero(t, left)
}

// TestMailSESConnectionsUpDown: rolling back with a bound domain succeeds, and applying the
// migration again leaves the golden schema.
func TestMailSESConnectionsUpDown(t *testing.T) {
	db, exec := mailClientFixture(t)
	migrated := dumpSchema(t, db)
	id := "44444444-4444-4444-4444-444444444444"
	exec(sesConnectionInsert, id, 10)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, status, created_by, ses_connection_id, created_at, updated_at)
		VALUES (1, 10, 'mail.example', 'z', 'mail.example', 'verified', 901, ?, now(), now())`, id)

	require.NoError(t, (&addMailSESConnections{}).Down(db))
	rolledBack := dumpSchema(t, db)
	assert.NotContains(t, rolledBack, "mail_ses_connections")
	assert.NotContains(t, rolledBack, "ses_connection_id")
	var domains int64
	require.NoError(t, db.Raw(`SELECT count(*) FROM mail_domains`).Scan(&domains).Error)
	assert.Equal(t, int64(1), domains, "rollback keeps the domain and returns it to instance routing")

	require.NoError(t, (&addMailSESConnections{}).Up(db))
	assert.Equal(t, migrated, dumpSchema(t, db), "up after down must leave the golden schema")
}

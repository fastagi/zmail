package migrations

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestMailDomainOwnDNSConstraints verifies dns_mode backfill, check constraints, and verified-only
// vs per-org uniqueness on mail_domains.
func TestMailDomainOwnDNSConstraints(t *testing.T) {
	db, exec := mailClientFixture(t)
	exec(`INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at) VALUES (11, 'Beta', 'beta', 901, now(), now())`)
	exec(`INSERT INTO mail_zones (id, organization_id, name, cloudflare_zone_id, status, created_by, created_at, updated_at)
		VALUES (1, 10, 'managed.test', 'cf-zone-1', 'active', 901, now(), now())`)
	exec(`INSERT INTO mail_cloudflare_connections (id, organization_id, account_id, zone_id, zone_name, worker, token_cipher, signing_cipher, active, created_at)
		VALUES ('11111111-1111-1111-1111-111111111111', 10, 'acc-1', 'z-byo', 'byo.test', 'worker-1', 'tok', 'sig', true, now())`)

	// Roll back to pre-migration schema, insert all three legacy Cloudflare modes, then migrate Up.
	require.NoError(t, (&addMailDomainOwnDNS{}).Down(db))
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, status, created_by, created_at, updated_at)
		VALUES (1, 10, 'op.test', 'z-op', 'op.test', 'verified', 901, now(), now())`)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, mail_zone_id, status, created_by, created_at, updated_at)
		VALUES (2, 10, 'managed.test', 'cf-zone-1', 'managed.test', 1, 'verified', 901, now(), now())`)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, cloudflare_connection_id, status, created_by, created_at, updated_at)
		VALUES (3, 10, 'byo.test', 'z-byo', 'byo.test', '11111111-1111-1111-1111-111111111111', 'verified', 901, now(), now())`)
	require.NoError(t, (&addMailDomainOwnDNS{}).Up(db))

	var modes []struct {
		ID      int
		DNSMode string
	}
	require.NoError(t, db.Raw(`SELECT id, dns_mode FROM mail_domains ORDER BY id`).Scan(&modes).Error)
	require.Len(t, modes, 3)
	assert.Equal(t, "cloudflare_operator", modes[0].DNSMode)
	assert.Equal(t, "cloudflare_managed", modes[1].DNSMode)
	assert.Equal(t, "cloudflare_byo", modes[2].DNSMode)

	// Two organizations can create competing pending external_dns_ses claims on the same domain.
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, verification_token, ses_region, created_by, created_at, updated_at)
		VALUES (4, 10, 'shared.test', '', 'shared.test', 'external_dns_ses', 'pending', 'tok-org-10', 'ap-northeast-1', 901, now(), now())`)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, verification_token, ses_region, created_by, created_at, updated_at)
		VALUES (5, 11, 'shared.test', '', 'shared.test', 'external_dns_ses', 'pending', 'tok-org-11', 'ap-northeast-1', 901, now(), now())`)

	// Same organization cannot create a duplicate pending claim for the same domain.
	assert.Error(t, db.Exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, verification_token, ses_region, created_by, created_at, updated_at)
		VALUES (6, 10, 'shared.test', '', 'shared.test', 'external_dns_ses', 'pending', 'tok-dup', 'ap-northeast-1', 901, now(), now())`).Error)

	// Exactly one organization may verify the domain.
	exec(`UPDATE mail_domains SET status = 'verified' WHERE id = 4`)
	assert.Error(t, db.Exec(`UPDATE mail_domains SET status = 'verified' WHERE id = 5`).Error,
		"a second verified row for the same domain must be rejected")

	// Invalid dns_mode and inbound_transition values are rejected by check constraints.
	assert.Error(t, db.Exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, created_by, created_at, updated_at)
		VALUES (7, 10, 'bad-mode.test', '', 'bad-mode.test', 'invalid_mode', 'pending', 901, now(), now())`).Error)
	assert.Error(t, db.Exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, inbound_transition, status, created_by, created_at, updated_at)
		VALUES (8, 10, 'bad-trans.test', '', 'bad-trans.test', 'triple', 'pending', 901, now(), now())`).Error)
}

// TestMailDomainOwnDNSUpDown verifies rolling back and re-applying produces the exact golden schema.
func TestMailDomainOwnDNSUpDown(t *testing.T) {
	db, _ := mailClientFixture(t)
	migrated := dumpSchema(t, db)
	require.NoError(t, (&addMailSESConnections{}).Down(db))
	require.NoError(t, (&addMailDomainOwnDNS{}).Down(db))
	rolledBack := dumpSchema(t, db)
	assert.NotContains(t, rolledBack, "dns_mode")
	assert.NotContains(t, rolledBack, "idx_mail_domains_verified_name")
	assert.NotContains(t, rolledBack, "idx_mail_domains_org_name")
	assert.Contains(t, rolledBack, "idx_mail_domains_name")
	require.NoError(t, (&addMailDomainOwnDNS{}).Up(db))
	require.NoError(t, (&addMailSESConnections{}).Up(db))
	assert.Equal(t, migrated, dumpSchema(t, db), "up after down must leave the golden schema")
}

// TestMailDomainOwnDNSDownPopulatedTable verifies rollback succeeds when competing pending
// external_dns_ses claims exist alongside legacy Cloudflare domains.
func TestMailDomainOwnDNSDownPopulatedTable(t *testing.T) {
	db, exec := mailClientFixture(t)
	exec(`INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at) VALUES (11, 'Beta', 'beta', 901, now(), now())`)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, created_by, created_at, updated_at)
		VALUES (1, 10, 'legacy.test', 'z-op', 'legacy.test', 'cloudflare_operator', 'verified', 901, now(), now())`)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, verification_token, ses_region, created_by, created_at, updated_at)
		VALUES (2, 10, 'shared.test', '', 'shared.test', 'external_dns_ses', 'pending', 'tok-10', 'ap-northeast-1', 901, now(), now())`)
	exec(`INSERT INTO mail_domains (id, organization_id, name, zone_id, zone_name, dns_mode, status, verification_token, ses_region, created_by, created_at, updated_at)
		VALUES (3, 11, 'shared.test', '', 'shared.test', 'external_dns_ses', 'pending', 'tok-11', 'ap-northeast-1', 901, now(), now())`)

	require.NoError(t, (&addMailDomainOwnDNS{}).Down(db))

	var remaining []string
	require.NoError(t, db.Raw(`SELECT name FROM mail_domains ORDER BY id`).Scan(&remaining).Error)
	assert.Equal(t, []string{"legacy.test"}, remaining, "legacy Cloudflare domains stay intact while external_dns_ses rows are removed on Down")

	require.NoError(t, (&addMailDomainOwnDNS{}).Up(db))
}
